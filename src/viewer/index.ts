import type { VRM } from '@pixiv/three-vrm'
import type { StrokeMap } from '../stage/stroke'
import type { ClipInfo, ClipSpec, ClipToy, CreateViewer, ModelInfo, ToyMode, Viewer, ViewerInput } from './api'
import type { HandStroke, Side } from './hands'
import type { Toy } from './toy'
import { VRMLoaderPlugin, VRMUtils } from '@pixiv/three-vrm'
import * as THREE from 'three'
import { OrbitControls } from 'three/addons/controls/OrbitControls.js'
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js'
import { strokeTime } from '../stage/stroke'
import { retarget } from './clip'
import { Face } from './face'
import { findHandStrokes, inDirection, sampleHands, strokingHand } from './hands'
import { LookAt } from './look'
import { resting, skipFrame } from './pace'
import { StandPose } from './stand'
import type { ThumbPose } from './toy'
import { fitThumb, grip, holdIn, makeToy } from './toy'

/**
 * Her page's 3D view (built as viewer.mjs, imported when the page first
 * opens): a VRM model, standing with the toy in her hand or playing a clip,
 * either way moving with the stroke the device is sent.
 */
export const createViewer: CreateViewer = (host, input, options = {}) => {
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true, powerPreference: 'high-performance' })
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, options.maxPixelRatio ?? 1.5))
  renderer.setClearColor(0x000000, 0)
  const canvas = renderer.domElement
  canvas.style.cssText = 'display:block;width:100%;height:100%;touch-action:none;outline:none'
  host.append(canvas)

  const scene = new THREE.Scene()
  const camera = new THREE.PerspectiveCamera(30, 1, 0.05, 60)
  const controls = new OrbitControls(camera, canvas)
  controls.enableDamping = true
  controls.dampingFactor = 0.12
  controls.screenSpacePanning = true
  controls.minDistance = 0.25
  controls.maxDistance = 10
  /** The camera in the user's hand, and when it last moved: every frame is drawn meanwhile. */
  let dragging = false
  let lastCamera = -Infinity
  /** When a frame was last drawn (-Infinity: the next one is drawn whatever she's doing). */
  let lastDraw = -Infinity
  const onCamStart = () => {
    dragging = true
  }
  const onCamEnd = () => {
    dragging = false
    lastCamera = performance.now()
  }
  const onCamChange = () => {
    lastCamera = performance.now()
  }
  controls.addEventListener('start', onCamStart)
  controls.addEventListener('end', onCamEnd)
  controls.addEventListener('change', onCamChange)

  const key = new THREE.DirectionalLight(0xFFFFFF, 2.4)
  key.position.set(1.2, 2.4, 2.2)
  const fill = new THREE.DirectionalLight(0xFFE6F0, 0.8)
  fill.position.set(-2, 1, 1)
  scene.add(key, fill, new THREE.AmbientLight(0xFFFFFF, 0.9))
  const floor = softShadow()
  scene.add(floor)

  let vrm: VRM | null = null
  let height = 1.6
  let stand: StandPose | null = null
  const face = new Face()
  const look = new LookAt()
  /** The toy in her hand in the standing pose, and the one a clip puts in a hand. */
  let standToy: Toy | null = null
  let handToy: Toy | null = null
  /** Which hand holds the toy in the clip, if one does. */
  let toyHand: Side | null = null
  let clipToy: ClipToy = 'auto'
  /** What the clip's time follows: the hips' stroke, or a hand's. */
  let activeMap: StrokeMap | null = null
  /** The hips' height at rest (metres), to bring her motion to a clip's units. */
  let hipsRestY = 1
  /** Her crotch in her body's frame (from the hips; +Z her front), metres. */
  let crotch: [number, number, number] = [0, -0.08, 0.03]
  /** The thumb fitted round the toy in the clip's hand. */
  let thumb: ThumbPose | null = null
  /** What the clip is (what follows the stroke, which hand holds the toy). */
  let info: ClipInfo | null = null
  /** The hands' strokes found in the clip last looked at (looking takes a moment). */
  let handsOf: { spec: ClipSpec, found: Record<Side, HandStroke | null> | null } | null = null
  let mixer: THREE.AnimationMixer | null = null
  let action: THREE.AnimationAction | null = null
  let clip: ClipSpec | null = null
  let clipOffset = 0
  let flip = false
  let toy: ToyMode = 'upright'
  /** The camera's aim, following her hips in a clip. */
  const aim = new THREE.Vector3()
  let disposed = false
  /** How far she's raised so no joint goes through the floor in a clip, and the lowest a joint may go. */
  let lift = 0
  let floorClear = 0.03

  /** Frame her whole body from the front (`facing`: which way her front points, radians about Y, 0 = +Z). */
  function frame(facing = 0, center?: THREE.Vector3) {
    const h = height
    aim.copy(center ?? new THREE.Vector3(0, h * 0.56, 0))
    controls.target.copy(aim)
    const dist = (h * 0.56) / Math.tan(THREE.MathUtils.degToRad(camera.fov / 2)) * 1.02
    const yaw = facing + THREE.MathUtils.degToRad(-16)
    camera.position.set(aim.x + Math.sin(yaw) * dist, aim.y + h * 0.1, aim.z + Math.cos(yaw) * dist)
    camera.near = Math.max(0.02, h * 0.02)
    camera.updateProjectionMatrix()
    controls.update()
    floor.scale.setScalar(h)
  }

  /** Where to aim at her whole body in a clip: over her hips, halfway up from the floor to the top of her head. */
  function bodyCenter(): THREE.Vector3 | null {
    if (!vrm)
      return null
    const hips = vrm.humanoid.getNormalizedBoneNode('hips')?.getWorldPosition(new THREE.Vector3())
    const head = vrm.humanoid.getNormalizedBoneNode('head')?.getWorldPosition(new THREE.Vector3())
    if (!hips)
      return null
    const top = Math.max(hips.y, head?.y ?? hips.y) + height * 0.1
    return new THREE.Vector3(hips.x, Math.max(height * 0.15, top / 2), hips.z)
  }

  /** Which way she faces now (radians about Y, 0 = +Z), from her hips' left–right line; null lying on her side. */
  function facing(): number | null {
    if (!vrm)
      return null
    vrm.scene.updateMatrixWorld(true)
    const l = vrm.humanoid.getNormalizedBoneNode('leftUpperLeg')?.getWorldPosition(new THREE.Vector3())
    const r = vrm.humanoid.getNormalizedBoneNode('rightUpperLeg')?.getWorldPosition(new THREE.Vector3())
    if (!l || !r)
      return null
    const left = l.sub(r)
    const fwd = new THREE.Vector3().crossVectors(left, new THREE.Vector3(0, 1, 0))
    if (fwd.length() < left.length() * 0.3)
      return null
    return Math.atan2(fwd.x, fwd.z)
  }

  function resize() {
    const w = Math.max(1, host.clientWidth)
    const hgt = Math.max(1, host.clientHeight)
    renderer.setSize(w, hgt, false)
    camera.aspect = w / hgt
    camera.updateProjectionMatrix()
    // Sizing clears the picture: the very next frame is drawn.
    lastDraw = -Infinity
  }
  const ro = new ResizeObserver(resize)
  ro.observe(host)
  resize()
  frame()

  function dropClip() {
    action?.stop()
    mixer?.stopAllAction()
    if (mixer && vrm)
      mixer.uncacheRoot(vrm.scene)
    mixer = null
    action = null
  }

  /** Take the toy out of her hand (and open it). */
  function dropHandToy() {
    if (toyHand && vrm)
      grip(vrm, toyHand, 0)
    handToy?.group.removeFromParent()
    toyHand = null
  }

  /**
   * Start the clip on her: what its time follows (the hips' stroke, else a
   * hand that strokes), and the toy in that hand (or the one picked).
   */
  function applyClip(reframe = true): ClipInfo | null {
    dropClip()
    dropHandToy()
    activeMap = null
    if (!vrm || !clip)
      return null
    const { clip: c, offset } = retarget(vrm, clip)
    clipOffset = offset
    mixer = new THREE.AnimationMixer(vrm.scene)
    action = mixer.clipAction(c)
    action.play()
    let map = clip.map
    let stroke: ClipInfo['stroke'] = map ? 'hips' : null
    let hand: Side | null = null
    const picked = clipToy === 'left' || clipToy === 'right' ? clipToy : null
    if (!map || picked) {
      // Her hands, followed over the clip: one going steadily back and
      // forth is stroking (and its stroke sets the time when the hips have none).
      if (handsOf?.spec !== clip) {
        const samples = sampleHands(vrm, mixer, action, offset)
        handsOf = { spec: clip, found: samples ? findHandStrokes(samples, clip.rest[1] / hipsRestY, height, 30, crotch) : null }
      }
      const found = handsOf.found
      const strokes = picked ? found?.[picked] ?? null : found && clipToy === 'auto' ? strokingHand(found) : null
      hand = picked ?? strokes?.side ?? null
      if (!map && strokes) {
        map = strokes.map
        stroke = 'hand'
      }
    }
    activeMap = map
    action.paused = !!map
    action.time = map ? Math.max(0, strokeTime(map, 0.5) - offset) : 0
    mixer.update(0)
    thumb = null
    if (hand && handToy) {
      // The opening goes the way the hand moves to go deeper (the other way
      // when the stroke is flipped).
      const towards = stroke === 'hand' && map ? inDirection(vrm, mixer, action, map, offset, hand) : null
      if (towards && flip)
        towards.negate()
      grip(vrm, hand, 1)
      const held = holdIn(vrm, handToy, hand, height, towards)
      if (held) {
        toyHand = hand
        thumb = fitThumb(vrm, hand, held.point, held.dir, handToy.radius, height)
        grip(vrm, hand, 1, thumb)
      }
    }
    if (reframe)
      frame(facing() ?? 0, bodyCenter() ?? undefined)
    info = { stroke, hand: toyHand, period: map ? map.period : null }
    return info
  }

  /** Every normalized bone back to rest (after a clip, before the standing pose). */
  function restPose() {
    vrm?.humanoid.resetNormalizedPose()
  }

  /**
   * A clip made for another body can put her feet (or knees, or hands)
   * through the floor: her proportions or her heels differ from the clip's.
   * Raise her by what's missing; never push her down (a clip lying on the
   * floor would sink).
   */
  const GROUND = ['leftToes', 'rightToes', 'leftFoot', 'rightFoot', 'leftLowerLeg', 'rightLowerLeg', 'leftHand', 'rightHand', 'hips', 'chest', 'head'] as const
  const _low = new THREE.Vector3()
  function keepAboveFloor(dt: number) {
    if (!vrm)
      return
    vrm.scene.position.y = 0
    vrm.scene.updateMatrixWorld(true)
    let low = Infinity
    for (const n of GROUND) {
      const b = vrm.humanoid.getNormalizedBoneNode(n)
      if (b)
        low = Math.min(low, b.getWorldPosition(_low).y)
    }
    const want = Number.isFinite(low) ? Math.max(0, floorClear - low) : 0
    // Up quickly, back down slowly, so it doesn't bob with the stroke.
    lift += (want - lift) * (1 - Math.exp(-dt / (want > lift ? 0.04 : 0.6)))
    vrm.scene.position.y = lift
  }

  const timer = new THREE.Timer()
  let t = 0
  let raf = 0
  /** The stroke's clip time last frame, eased so a jump in the stream doesn't snap. */
  let shownTime = -1
  function tick(now: number) {
    raf = requestAnimationFrame(tick)
    // Read every frame, drawn or not, so her mouth and the stroke are never a frame behind.
    let inp: ViewerInput
    try {
      inp = input()
    }
    catch {
      inp = { axes: {}, moving: false, spm: 0, mouth: { aa: 0, ih: 0, ou: 0, ee: 0, oh: 0 } }
    }
    // Standing still, mouth shut: 30 frames a second. Everything below goes by the time passed, so a frame left out changes nothing else.
    const selfPlaying = !!(clip && mixer && action && !activeMap)
    if (skipFrame(resting(inp, selfPlaying, dragging ? 0 : now - lastCamera), now - lastDraw))
      return
    lastDraw = now
    timer.update()
    const dt = Math.min(0.1, timer.getDelta())
    t += dt
    if (vrm) {
      if (clip && mixer && action) {
        // Not every clip moves the neck and head: back to rest first, so
        // turning to the camera doesn't pile up frame on frame.
        vrm.humanoid.getNormalizedBoneNode('neck')?.quaternion.identity()
        vrm.humanoid.getNormalizedBoneNode('head')?.quaternion.identity()
        if (activeMap) {
          const want = strokeTime(activeMap, inp.axes.L0 ?? 0.5, flip) - clipOffset
          shownTime = shownTime < 0 ? want : shownTime + (want - shownTime) * (1 - Math.exp(-dt / 0.025))
          action.time = Math.max(0, shownTime)
          mixer.update(0)
        }
        else {
          mixer.update(dt)
        }
        if (toyHand)
          grip(vrm, toyHand, 1, thumb)
        keepAboveFloor(dt)
        // Follow her with the camera's aim, gently.
        const want = bodyCenter()
        if (want) {
          const step = want.sub(aim).multiplyScalar(1 - Math.exp(-dt / 0.6))
          aim.add(step)
          controls.target.add(step)
          camera.position.add(step)
        }
      }
      else if (stand) {
        if (lift) {
          lift = 0
          vrm.scene.position.y = 0
        }
        stand.mode = toy
        stand.update(t, dt, inp)
      }
      look.update(vrm, camera, dt)
      face.update(vrm, dt, inp)
      vrm.update(dt)
    }
    controls.update()
    renderer.render(scene, camera)
  }
  raf = requestAnimationFrame(tick)

  function clearModel() {
    dropClip()
    dropHandToy()
    if (vrm) {
      scene.remove(vrm.scene)
      VRMUtils.deepDispose(vrm.scene)
    }
    for (const t of [standToy, handToy]) {
      if (t) {
        t.group.removeFromParent()
        VRMUtils.deepDispose(t.group)
      }
    }
    vrm = null
    stand = null
    standToy = null
    handToy = null
  }

  const viewer: Viewer = {
    async loadModel(data: ArrayBuffer): Promise<ModelInfo> {
      const loader = new GLTFLoader()
      loader.register(parser => new VRMLoaderPlugin(parser))
      const gltf = await loader.parseAsync(data, '')
      const next = gltf.userData.vrm as VRM | undefined
      if (!next) {
        VRMUtils.deepDispose(gltf.scene)
        throw new Error('That file isn\'t a VRM model (no VRM data in it).')
      }
      if (disposed) {
        VRMUtils.deepDispose(next.scene)
        throw new Error('closed')
      }
      clearModel()
      VRMUtils.removeUnnecessaryVertices(gltf.scene)
      VRMUtils.combineSkeletons(gltf.scene)
      VRMUtils.rotateVRM0(next)
      next.scene.traverse((o) => {
        o.frustumCulled = false
      })
      vrm = next
      scene.add(next.scene)
      next.scene.updateMatrixWorld(true)
      if (next.lookAt)
        next.lookAt.target = camera
      // Height: the top of the head bone plus a bit, or the model's box.
      const box = new THREE.Box3().setFromObject(next.scene)
      const headY = next.humanoid.getNormalizedBoneNode('head')?.getWorldPosition(new THREE.Vector3()).y ?? 0
      height = THREE.MathUtils.clamp(Number.isFinite(box.max.y) && box.max.y > 0.3 ? box.max.y : headY * 1.12 || 1.6, 0.3, 4)
      // A joint may come down to about half its toes' height at rest (toes on the floor).
      const toes = next.humanoid.getNormalizedBoneNode('leftToes')?.getWorldPosition(new THREE.Vector3()).y
      floorClear = THREE.MathUtils.clamp((toes ?? height * 0.03) * 0.5, height * 0.008, height * 0.04)
      lift = 0
      const hipsAt = next.humanoid.getNormalizedBoneNode('hips')?.getWorldPosition(new THREE.Vector3())
      hipsRestY = Math.max(0.1, hipsAt?.y ?? height * 0.53)
      // Her crotch: between the tops of her legs, a little lower and forwards.
      const legL = next.humanoid.getNormalizedBoneNode('leftUpperLeg')?.getWorldPosition(new THREE.Vector3())
      const legR = next.humanoid.getNormalizedBoneNode('rightUpperLeg')?.getWorldPosition(new THREE.Vector3())
      crotch = hipsAt && legL && legR
        ? [0, (legL.y + legR.y) / 2 - hipsAt.y - height * 0.04, height * 0.02]
        : [0, -height * 0.08, height * 0.02]
      handsOf = null
      standToy = makeToy(height)
      handToy = makeToy(height)
      stand = new StandPose(next, height, standToy)
      scene.add(standToy.group)
      shownTime = -1
      applyClip(false)
      standToy.group.visible = !clip && toy !== 'off'
      frame()
      const meta = (next.meta ?? null) as unknown as Record<string, unknown> | null
      return { meta, height }
    },
    setClip(spec, mode = 'auto') {
      clip = spec
      clipToy = mode
      shownTime = -1
      lift = 0
      if (vrm)
        vrm.scene.position.y = 0
      if (!spec) {
        dropClip()
        dropHandToy()
        activeMap = null
        restPose()
        if (standToy)
          standToy.group.visible = toy !== 'off'
        frame()
        return null
      }
      if (standToy)
        standToy.group.visible = false
      return applyClip()
    },
    setClipToy(mode) {
      clipToy = mode
      if (!clip || !vrm)
        return null
      shownTime = -1
      return applyClip(false)
    },
    setFlip(f) {
      if (f === flip)
        return
      flip = f
      // A toy in a stroking hand turns round with the stroke.
      if (clip && vrm && toyHand && info?.stroke === 'hand') {
        shownTime = -1
        applyClip(false)
      }
    },
    setToy(mode) {
      toy = mode
      if (standToy && !clip)
        standToy.group.visible = mode !== 'off'
    },
    setLook(on) {
      look.on = on
    },
    resetCamera() {
      frame()
    },
    dispose() {
      if (disposed)
        return
      disposed = true
      cancelAnimationFrame(raf)
      ro.disconnect()
      clearModel()
      controls.removeEventListener('start', onCamStart)
      controls.removeEventListener('end', onCamEnd)
      controls.removeEventListener('change', onCamChange)
      controls.dispose()
      renderer.dispose()
      renderer.forceContextLoss()
      canvas.remove()
    },
  }
  return viewer
}

/** A soft round shadow on the floor under her (scaled to her height). */
function softShadow(): THREE.Mesh {
  const c = document.createElement('canvas')
  c.width = c.height = 128
  const g = c.getContext('2d')!
  const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64)
  grad.addColorStop(0, 'rgba(0,0,0,0.45)')
  grad.addColorStop(0.55, 'rgba(0,0,0,0.18)')
  grad.addColorStop(1, 'rgba(0,0,0,0)')
  g.fillStyle = grad
  g.fillRect(0, 0, 128, 128)
  const tex = new THREE.CanvasTexture(c)
  const m = new THREE.Mesh(new THREE.CircleGeometry(0.32, 40), new THREE.MeshBasicMaterial({ map: tex, transparent: true, depthWrite: false }))
  m.rotation.x = -Math.PI / 2
  m.position.y = 0.002
  return m
}
