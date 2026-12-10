// Builds dist/ as a plugin folder: manifest.json, index.js (one self-contained
// ES module), viewer.mjs (her 3D page, loaded only when it opens), the osr-emu
// emulator and the licences of what they bundle. Then the plugin zip.
//   node build.mjs [--minify] [--public] [--watch]
// Without --public, keys in a local .env (VENICE_API_KEY, ABLITERATION_API_KEY,
// FISH_API_KEY) are baked in as built-in keys, for your own copy: that zip
// (playmate.zip) and dist/ carry them, so don't share either. The values are
// never printed.
// --public ignores .env entirely and writes release/playmate-<version>.zip and
// release/manifest.json, the files a GitHub release needs.
// --watch rebuilds dist/ on every save and makes no zip: load dist/ in
// playhound (Settings → Plugins → Load from folder…) and it reloads by itself.

import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { crc32, deflateRawSync } from 'node:zlib'

const here = dirname(fileURLToPath(import.meta.url))
const esbuild = await import('esbuild')
const PUBLIC = process.argv.includes('--public')
const WATCH = process.argv.includes('--watch')
const MINIFY = process.argv.includes('--minify')

/** KEY=VALUE lines; # comments; optional quotes. Missing file -> {}. */
function readEnv(file) {
  const out = {}
  if (!existsSync(file))
    return out
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const t = line.trim()
    if (!t || t.startsWith('#'))
      continue
    const m = /^(?:export\s+)?([\w.]+)\s*=\s*(.*)$/.exec(t)
    if (!m)
      continue
    let v = m[2].trim()
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith('\'') && v.endsWith('\'')))
      v = v.slice(1, -1)
    out[m[1]] = v
  }
  return out
}

const env = PUBLIC ? {} : readEnv(join(here, '.env'))
const keys = {
  venice: env.VENICE_API_KEY ?? '',
  abliteration: env.ABLITERATION_API_KEY ?? '',
  fish: env.FISH_API_KEY ?? '',
}
const baked = Object.values(keys).filter(Boolean).length

const manifest = JSON.parse(readFileSync(join(here, 'manifest.json'), 'utf8'))
const dist = join(here, 'dist')
mkdirSync(dist, { recursive: true })

const common = {
  bundle: true,
  format: 'esm',
  platform: 'browser',
  target: 'chrome120',
  charset: 'utf8',
  legalComments: 'none',
  minify: MINIFY,
  logLevel: 'warning',
}
const builds = [
  {
    ...common,
    entryPoints: [join(here, 'src/index.ts')],
    outfile: join(dist, 'index.js'),
    banner: { js: `// playmate ${manifest.version}` },
    define: { __PLAYMATE_KEYS__: JSON.stringify(keys) },
  },
  {
    // three.js and three-vrm: about a megabyte, so it stays out of index.js
    // and is imported the first time her page opens.
    ...common,
    entryPoints: [join(here, 'src/viewer/index.ts')],
    outfile: join(dist, 'viewer.mjs'),
    banner: { js: `// playmate ${manifest.version} viewer: three.js (MIT), three-vrm (MIT, pixiv Inc.)` },
  },
]

// The emulator (8 MB, bundles three.js) ships as its own file and is loaded on
// demand, so it never weighs on the plugin's startup.
const emuDir = join(here, 'node_modules/osr-emu')
const emu = readFileSync(join(emuDir, 'dist/osr-emu.dist.module.min.js'))
const emuLicense = readFileSync(join(emuDir, 'LICENSE'))
// osr-emu and the viewer bundle three.js, whose licence has to travel with them.
const threeLicense = readFileSync(join(here, 'node_modules/three/LICENSE'))
const vrmLicense = readFileSync(join(here, 'node_modules/@pixiv/three-vrm/LICENSE'))
const extras = [
  ['osr-emu.mjs', emu],
  ['osr-emu.LICENSE.txt', emuLicense],
  ['three.LICENSE.txt', threeLicense],
  ['three-vrm.LICENSE.txt', vrmLicense],
]
for (const [name, data] of extras)
  writeFileSync(join(dist, name), data)
// dist/ is a whole plugin folder, so playhound can load it as one.
copyFileSync(join(here, 'manifest.json'), join(dist, 'manifest.json'))

if (WATCH) {
  const stamp = () => new Date().toLocaleTimeString()
  for (const b of builds) {
    const name = b.outfile.split(/[\\/]/).pop()
    const c = await esbuild.context({
      ...b,
      plugins: [{
        name: 'say',
        setup(build) {
          build.onEnd((r) => {
            if (!r.errors.length)
              console.log(`${stamp()} ${name} built`)
          })
        },
      }],
    })
    await c.watch()
  }
  console.log(`Watching src/. Load ${dist} in playhound: Settings → Plugins → Load from folder…${baked ? ' (dist/ has your built-in keys: don\'t share it)' : ''}`)
}
else {
  await Promise.all(builds.map(b => esbuild.build(b)))
}

// ─── zip (deflate, no zip64) ─────────────────────────────────────────────────
function zip(files) {
  const locals = []
  const centrals = []
  let offset = 0
  const time = 0
  const date = ((2026 - 1980) << 9) | (1 << 5) | 1
  for (const [name, data] of files) {
    const nameBuf = Buffer.from(name, 'utf8')
    const packed = deflateRawSync(data, { level: 9 })
    const crc = crc32(data) >>> 0
    const local = Buffer.alloc(30)
    local.writeUInt32LE(0x04034B50, 0)
    local.writeUInt16LE(20, 4)
    local.writeUInt16LE(0x0800, 6) // UTF-8 names
    local.writeUInt16LE(8, 8) // deflate
    local.writeUInt16LE(time, 10)
    local.writeUInt16LE(date, 12)
    local.writeUInt32LE(crc, 14)
    local.writeUInt32LE(packed.length, 18)
    local.writeUInt32LE(data.length, 22)
    local.writeUInt16LE(nameBuf.length, 26)
    local.writeUInt16LE(0, 28)
    locals.push(local, nameBuf, packed)
    const central = Buffer.alloc(46)
    central.writeUInt32LE(0x02014B50, 0)
    central.writeUInt16LE(20, 4)
    central.writeUInt16LE(20, 6)
    central.writeUInt16LE(0x0800, 8)
    central.writeUInt16LE(8, 10)
    central.writeUInt16LE(time, 12)
    central.writeUInt16LE(date, 14)
    central.writeUInt32LE(crc, 16)
    central.writeUInt32LE(packed.length, 20)
    central.writeUInt32LE(data.length, 24)
    central.writeUInt16LE(nameBuf.length, 28)
    central.writeUInt32LE(offset, 42)
    centrals.push(central, nameBuf)
    offset += 30 + nameBuf.length + packed.length
  }
  const cd = Buffer.concat(centrals)
  const end = Buffer.alloc(22)
  end.writeUInt32LE(0x06054B50, 0)
  end.writeUInt16LE(files.length, 8)
  end.writeUInt16LE(files.length, 10)
  end.writeUInt32LE(cd.length, 12)
  end.writeUInt32LE(offset, 16)
  return Buffer.concat([...locals, cd, end])
}

if (!WATCH) {
  const out = zip([
    ['manifest.json', readFileSync(join(here, 'manifest.json'))],
    ['index.js', readFileSync(join(dist, 'index.js'))],
    ['viewer.mjs', readFileSync(join(dist, 'viewer.mjs'))],
    ...extras,
  ])
  if (PUBLIC) {
    mkdirSync(join(here, 'release'), { recursive: true })
    writeFileSync(join(here, 'release', `playmate-${manifest.version}.zip`), out)
    // The store in playhound reads this to show the plugin before downloading it.
    writeFileSync(join(here, 'release', 'manifest.json'), `${JSON.stringify(manifest, null, 2)}\n`)
  }
  else {
    writeFileSync(join(here, 'playmate.zip'), out)
  }
  console.log(`playmate.zip: ${out.length} bytes (v${manifest.version}), ${baked} built-in key${baked === 1 ? '' : 's'}${baked ? ' (do not share this zip)' : ''}`)
}
