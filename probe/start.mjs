// Throwaway: does every window of the built app read the slide folder?
// SCEN: start | midshow | crash | popout. N: starts.
import { execFileSync } from 'node:child_process'
import * as crypto from 'node:crypto'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import * as zlib from 'node:zlib'
import { launchApp } from '../e2e/driver/index.mjs'

// It ends other processes by name between starts: never on a developer's PC.
if (!process.env.GITHUB_ACTIONS) throw new Error('GitHub runners only')

const way = 'build'
const scen = process.env.SCEN ?? 'start'
const starts = Number(process.env.N ?? 10)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), p))

const crcT = new Int32Array(256).map((_, n) => {
  let c = n
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
  return c
})
const chunk = (t, d) => {
  const len = Buffer.alloc(4)
  len.writeUInt32BE(d.length)
  const body = Buffer.concat([Buffer.from(t), d])
  let c = -1
  for (const b of body) c = crcT[(c ^ b) & 0xff] ^ (c >>> 8)
  const crc = Buffer.alloc(4)
  crc.writeUInt32BE((c ^ -1) >>> 0)
  return Buffer.concat([len, body, crc])
}
function noise(w, h) {
  const ih = Buffer.alloc(13)
  ih.writeUInt32BE(w, 0)
  ih.writeUInt32BE(h, 4)
  ih[8] = 8
  ih[9] = 2
  const rows = []
  for (let y = 0; y < h; y++) rows.push(Buffer.from([0]), crypto.randomBytes(w * 3))
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ih),
    chunk('IDAT', zlib.deflateSync(Buffer.concat(rows), { level: 0 })),
    chunk('IEND', Buffer.alloc(0))
  ])
}

const pictures = Array.from({ length: 3 }, () => noise(1920, 1080))
function seed() {
  const data = tmp('bc-start-')
  const ids = []
  const deck = (name, source, pngs, extra = {}) => {
    const id = crypto.randomUUID()
    const dir = path.join(data, 'decks', id)
    fs.mkdirSync(dir, { recursive: true })
    const slides = pngs.map((b, i) => {
      const file = String(i + 1).padStart(3, '0') + '.png'
      fs.writeFileSync(path.join(dir, file), b)
      return { file, notes: '' }
    })
    fs.writeFileSync(
      path.join(dir, 'deck.json'),
      JSON.stringify({ id, name, source, width: 1920, height: 1080, slides, ...extra })
    )
    ids.push(id)
    return { id, slides }
  }
  const stills = deck('Stills', 'folder', pictures)
  const web = deck('Web', 'web', [noise(192, 108)], { web: { url: 'about:blank' } })
  fs.writeFileSync(
    path.join(data, 'events.json'),
    JSON.stringify([{ id: crypto.randomUUID(), name: 'Start', deckIds: ids }])
  )
  return { data, stills, web }
}

const roleOf = (url) =>
  url.includes('role=omt')
    ? 'omt'
    : url.includes('#/output')
      ? 'hdmi'
      : url.includes('popout.html')
        ? 'popout'
        : url.includes('#/prepare')
          ? 'prepare'
          : 'main'
const LABEL = { main: /^main$/, hdmi: /^output-\d+$/, omt: /^omt-\d+$/, popout: /^popout-/, prepare: /^prepare-/ }
const TITLE = { hdmi: 'Bridgecast HDMI', omt: 'Bridgecast OMT' }

const LOOK = async ([deckId, bytes]) => {
  const within = (p) => Promise.race([p, new Promise((s) => setTimeout(() => s('no answer'), 10000))])
  const read = (url) =>
    within(
      fetch(url, { cache: 'reload' }).then(
        async (x) => ((await x.arrayBuffer()).byteLength === bytes ? 'ok' : 'status ' + x.status),
        () => 'refused'
      )
    )
  const pics = [...document.querySelectorAll('img')].filter((i) => /\/\d{3}\.png/.test(i.src))
  return {
    label: window.__TAURI_INTERNALS__?.metadata?.currentWindow?.label ?? null,
    url: location.href,
    cmd: !window.api?.getSession
      ? 'none'
      : await within(window.api.getSession().then(() => 'ok', (e) => 'error ' + e)),
    mapped: await read(`https://bridgecast-slides.example/${deckId}/001.png`),
    slide: await read(`http://slide.localhost/${deckId}/001.png`),
    pics: pics.length,
    loaded: pics.filter((i) => i.complete && i.naturalWidth > 0).length,
    hosts: [...new Set(pics.map((i) => new URL(i.src).host))]
  }
}

const until = async (what, fn, ms = 20000) => {
  const end = Date.now() + ms
  for (;;) {
    const v = await fn()
    if (v) return v
    if (Date.now() > end) throw new Error(`no ${what} after ${ms} ms`)
    await sleep(200)
  }
}

async function one(fixture) {
  const { data, stills, web } = fixture
  const app = await launchApp({
    env: {
      PPT_SHARE_USER_DATA: data,
      PPT_OUTPUT_DUMP: path.join(tmp('bc-start-d-'), 'd.json'),
      PPT_ENGINE_FAKE: '1',
      PPT_OMT_FAKE: '1',
      PPT_NDI_FAKE: 'missing',
      PPT_KEY_HOOK_FAKE: '',
      PPT_SKIP_HOME: '1',
      PPT_SKIP_TOUR: '1',
      ELECTRON_RENDERER_URL: ''
    }
  })
  const bad = []
  const seen = []
  try {
    const win = await app.firstWindow()
    await win.waitForSelector('.app')
    const page = (role, not) =>
      until(`${role} window`, async () => {
        for (const p of app.windows()) {
          if (roleOf(p.url()) !== role || p.url() === 'about:blank') continue
          if (not && p === not) continue
          return p
        }
        return null
      })
    const check = async (role, p, when, needsPicture = role !== 'prepare') => {
      let got
      await until(
        `picture in ${role}`,
        async () => {
          got = await p.evaluate(LOOK, [stills.id, pictures[0].length]).catch((e) => ({ error: String(e).slice(0, 120) }))
          return !got.error && (!needsPicture || (got.pics > 0 && got.loaded === got.pics))
        },
        12000
      ).catch(() => {})
      const wrong = []
      if (got.error) wrong.push(got.error)
      else {
        if (!LABEL[role].test(got.label ?? '')) wrong.push(`label ${got.label}`)
        if (got.cmd !== (role === 'popout' ? 'none' : 'ok')) wrong.push(`command ${got.cmd}`)
        if (got.mapped !== 'ok') wrong.push(`mapped ${got.mapped}`)
        if (needsPicture && !(got.pics > 0 && got.loaded === got.pics))
          wrong.push(`pictures ${got.loaded}/${got.pics}`)
        if (got.hosts.some((h) => h !== 'bridgecast-slides.example'))
          wrong.push(`picture from ${got.hosts.join('+')}`)
      }
      seen.push(`${role}:${got.hosts?.join('+') || '-'}`)
      if (wrong.length)
        bad.push(`${when} ${role}: ${wrong.join(', ')} [shows from ${got.hosts?.join('+') || 'nothing'}, loaded ${got.loaded}/${got.pics}, slide:// ${got.slide}]`)
    }

    const prim = (await app.getDisplays()).primaryDisplay
    const b = prim.bounds
    await app.setFakeDisplays([
      { id: prim.id, label: 'Display 1', width: b.width, height: b.height, primary: true, bounds: b },
      { id: 515151, label: 'E2E OUTPUT', width: 1920, height: 1080, primary: false, bounds: { x: b.x + b.width - 960, y: b.y + b.height - 540, width: 960, height: 540 } }
    ])
    const outputs = async () => {
      await win.evaluate(() => window.api.setHdmi({ enabled: true, displayId: 515151 }))
      await win.evaluate(() => window.api.setOmt({ enabled: true, name: 'Bridgecast', fps: 30 }))
    }
    const take = () =>
      win.evaluate((a) => window.api.dispatch(a), { type: 'take', deckId: stills.id, file: stills.slides[0].file })
    if (scen === 'midshow') {
      await take()
      await sleep(2000)
      await outputs()
    } else {
      await outputs()
      await take()
    }
    const hdmi = await page('hdmi')
    const omt = await page('omt')
    await check('main', win, 'first')
    await check('hdmi', hdmi, 'first')
    await check('omt', omt, 'first')

    if (scen === 'crash') {
      for (const [role, old] of [['hdmi', hdmi], ['omt', omt]]) {
        await app.crashWindowRenderer(TITLE[role])
        await check(role, await page(role, old), 'after crash')
      }
    }
    if (scen === 'popout') {
      await app.setContentSizeOf(win.url(), 1440, 900)
      await sleep(600)
      // The panel with the next slide is headed "Info".
      for (const [id, title] of [['up-next', 'Info'], ['notes', 'Notes']]) {
        await win.evaluate((p) => window.__dock.api().getPanel(p)?.api.setActive(), id)
        const before = app.windows().filter((p) => roleOf(p.url()) === 'popout')
        await win.getByRole('button', { name: `Pop out ${title}`, exact: true }).click()
        const pop = await until(`pop-out ${title}`, async () =>
          app.windows().find((p) => roleOf(p.url()) === 'popout' && !before.includes(p))
        )
        // Notes has no picture: only the folder is checked there.
        await check('popout', pop, `pop-out ${title}`, id !== 'notes')
      }
      await win.evaluate((d) => window.api.openPrepare(d), web.id)
      await check('prepare', await page('prepare'), 'prepare')
    }
    const shown = (await app.listWindowsByTitle('Bridgecast HDMI')).some((w) => w.visible)
    if (!shown) bad.push('HDMI window not shown')
  } catch (e) {
    bad.push(String(e).split('\n')[0].slice(0, 200))
  } finally {
    await app.close().catch(() => {})
    for (const exe of ['bridgecast-tauri.exe', 'msedgewebview2.exe'])
      try {
        execFileSync('taskkill', ['/F', '/T', '/IM', exe], { stdio: 'ignore' })
      } catch {
        // None left.
      }
    await sleep(1000)
  }
  return { bad, seen }
}

const kept = seed()
let passed = 0
for (let i = 0; i < starts; i++) {
  // A start scenario alternates: a new data folder (cold profile, outputs off) and one that stays
  // (warm profile, outputs saved as on, so their windows are built during the start).
  const reuse = scen === 'start' && i % 2 === 1
  const t = Date.now()
  const { bad, seen } = await one(reuse ? kept : seed())
  if (!bad.length) passed++
  console.log(
    `START ${way} ${scen} ${i} ${reuse ? 'kept' : 'fresh'} ${bad.length ? 'FAIL' : 'PASS'} ${((Date.now() - t) / 1000).toFixed(0)}s ${bad.join(' | ') || seen.join(' ')}`
  )
}
console.log(`SUMMARY ${way} ${scen} passed ${passed} of ${starts}`)
process.exit(0)
