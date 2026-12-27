// Does the mirror still get new pictures when the window it mirrors cannot be seen? For a GitHub
// Windows runner (.github/workflows/mirror-probe.yml): never run it on a PC in use, it opens windows.
// A window that changes ten times a second is mirrored by the helper's own MirrorHost, and the new
// pictures are counted through the app's own capture path: on screen, covered by another window,
// outside every display; with the DWM thumbnail and with the WGC fallback.
//   electron e2e/mirror-probe/probe.mjs <MirrorProbe.exe>
import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import * as readline from 'node:readline'
import { fileURLToPath } from 'node:url'
import { app, BrowserWindow, desktopCapturer, screen } from 'electron'

const here = path.dirname(fileURLToPath(import.meta.url))
const exe = process.argv.at(-1)
const [W, H, SECONDS] = [640, 360, 4]
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

// Chromium stops painting windows it sees as hidden: that is its own rule, not the one measured.
app.commandLine.appendSwitch('disable-features', 'CalculateNativeWinOcclusion')
app.on('window-all-closed', () => {})

/** The helper program as a child: `next()` is its next JSON line, `say` writes one to it. */
function run(args, env) {
  const child = spawn(exe, args.map(String), { env: { ...process.env, ...env } })
  const lines = readline.createInterface({ input: child.stdout })[Symbol.asyncIterator]()
  const log = []
  child.stderr.on('data', (d) => log.push(String(d).trim()))
  return {
    log,
    next: async () => JSON.parse((await lines.next()).value),
    say: (line) => child.stdin.write(`${line}\n`),
    end: () =>
      new Promise((r) => {
        child.once('exit', r)
        child.stdin.end()
      })
  }
}

async function chromiumSource(x, y) {
  const win = new BrowserWindow({
    x,
    y,
    width: W,
    height: H,
    frame: false,
    focusable: false,
    skipTaskbar: true,
    webPreferences: { backgroundThrottling: false }
  })
  const page = `<body style="margin:0"><canvas width="${W}" height="${H}"></canvas><script>
    const g = document.querySelector('canvas').getContext('2d'); let last = 0; window.drawn = 0
    function frame(t) {
      if (t - last >= 100) { last = t; window.drawn++
        g.fillStyle = 'navy'; g.fillRect(0, 0, ${W}, ${H})
        g.fillStyle = 'white'; g.fillRect(window.drawn * 23 % ${W}, 0, 40, ${H}) }
      requestAnimationFrame(frame)
    }
    requestAnimationFrame(frame)</script>`
  await win.loadURL(`data:text/html,${encodeURIComponent(page)}`)
  return {
    hwnd: win.getNativeWindowHandle().readUInt32LE(0),
    move: async (nx, ny) => {
      win.setPosition(nx, ny)
      return win.getPosition()
    },
    count: () => win.webContents.executeJavaScript('window.drawn'),
    close: async () => win.destroy()
  }
}

async function gdiSource(x, y) {
  const child = run(['source', x, y, W, H])
  const { hwnd } = await child.next()
  const ask = async (line) => {
    child.say(line)
    return child.next()
  }
  return {
    hwnd,
    move: async (nx, ny) => {
      const at = await ask(`move ${nx} ${ny}`)
      return [at.left, at.top]
    },
    count: async () => (await ask('count')).paints,
    still: () => ask('still'),
    close: child.end
  }
}

app.whenReady().then(async () => {
  const displays = screen.getAllDisplays().map((d) => d.bounds)
  const left = Math.min(...displays.map((b) => b.x))
  const right = Math.max(...displays.map((b) => b.x + b.width))
  console.log('displays', JSON.stringify(displays))

  const counter = new BrowserWindow({
    x: left,
    y: Math.max(...displays.map((b) => b.y + b.height)) + 200,
    width: 200,
    height: 100,
    frame: false,
    focusable: false,
    skipTaskbar: true,
    webPreferences: { backgroundThrottling: false }
  })
  await counter.loadFile(path.join(here, 'capture.html'))

  const rows = []
  const places = [
    ['on screen', [40, 40], false],
    ['behind another window', [40, 40], true],
    ['outside all displays', [right + 200, 40], false]
  ]
  async function measure(kind, source, mode, place, covered, still = false) {
    const [x, y] = await source.move(...place[1])
    let cover = null
    if (covered) {
      cover = new BrowserWindow({
        x: 0,
        y: 0,
        width: W + 80,
        height: H + 80,
        frame: false,
        focusable: false,
        alwaysOnTop: true,
        backgroundColor: '#444444'
      })
      cover.showInactive()
    }
    // The mirror is parked left of every display, where the helper puts it.
    const mirror = run(['mirror', source.hwnd, left - W - 200, 40, W, H], {
      PPT_BRIDGE_FORCE_WGC: mode === 'WGC' ? '1' : ''
    })
    const { hwnd } = await mirror.next()
    await sleep(500)
    const found = (await desktopCapturer.getSources({ types: ['window'] })).find((s) =>
      s.id.startsWith(`window:${hwnd}:`)
    )
    let seen = null
    let painted = null
    if (found) {
      const before = await source.count()
      const from = Date.now()
      seen = await counter.webContents.executeJavaScript(
        `window.count(${JSON.stringify(found.id)}, ${SECONDS * 1000})`
      )
      painted = ((await source.count()) - before) / ((Date.now() - from) / 1000)
    }
    await mirror.end()
    cover?.destroy()
    const row = {
      kind,
      mode,
      place: still ? `${place[0]}, not changing (control)` : place[0],
      at: `${x},${y}`,
      painted: painted === null ? '-' : painted.toFixed(1),
      pictures: seen ? (seen.changes / SECONDS).toFixed(1) : 'no capture source',
      light: seen?.light ?? '-',
      size: seen?.size ?? '-',
      said: mirror.log.join(' ').match(/mirror: \w+/)?.[0] ?? mirror.log.join(' ').slice(0, 200)
    }
    rows.push(row)
    console.log(JSON.stringify(row))
  }

  for (const [kind, open] of [
    ['GDI', gdiSource],
    ['GPU (Chromium)', chromiumSource]
  ]) {
    const source = await open(40, 40)
    for (const mode of ['DWM', 'WGC']) {
      for (const place of places) await measure(kind, source, mode, place, place[2])
    }
    if (source.still) {
      await source.still()
      await measure(kind, source, 'DWM', places[0], false, true)
    }
    await source.close()
  }

  const table = [
    '| Window | Mirror | Where the window is | at | painted /s | new pictures /s | brightness | helper said |',
    '|---|---|---|---|---|---|---|---|',
    ...rows.map(
      (r) =>
        `| ${r.kind} | ${r.mode} | ${r.place} | ${r.at} | ${r.painted} | ${r.pictures} | ${r.light} | ${r.said} |`
    )
  ].join('\n')
  console.log(`\n${table}`)
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, table)
  // A runner where even the window on screen gives nothing has measured nothing.
  app.exit(rows.some((r) => r.place === 'on screen' && Number(r.pictures) > 0) ? 0 : 1)
})
