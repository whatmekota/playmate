import type { VRM } from '@pixiv/three-vrm'
import type { ViewerInput } from './api'

/** Her face whatever the body does: blinking, the mouth on her voice, a little warmth with speed. */
export class Face {
  private blinkAt = 1.5
  private blinkT = -1

  update(vrm: VRM, dt: number, input: ViewerInput) {
    const em = vrm.expressionManager
    if (!em)
      return
    this.blinkAt -= dt
    if (this.blinkAt <= 0 && this.blinkT < 0) {
      this.blinkT = 0
      this.blinkAt = 2 + Math.random() * 4
    }
    let blink = 0
    if (this.blinkT >= 0) {
      this.blinkT += dt
      const k = this.blinkT / 0.16
      blink = k < 0.5 ? k * 2 : Math.max(0, 2 - k * 2)
      if (k >= 1)
        this.blinkT = -1
    }
    em.setValue('blink', blink)
    const m = input.mouth
    em.setValue('aa', m.aa)
    em.setValue('ih', m.ih)
    em.setValue('ou', m.ou)
    em.setValue('ee', m.ee)
    em.setValue('oh', m.oh)
    em.setValue('relaxed', 0.12 + Math.min(0.2, input.spm / 600))
  }
}
