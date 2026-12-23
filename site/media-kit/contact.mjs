/* eslint-disable @typescript-eslint/explicit-function-return-type */
// contact.png: every picture and clip of a capture on one sheet.
//   electron site/media-kit/contact.mjs <capture folder>
import { app, BrowserWindow } from 'electron'
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'

const out = path.resolve(process.argv.at(-1))
const COLUMNS = 6
const CELL = { width: 420, height: 290 }

// A window cannot be taller than the runner's screen, so the page is sized through DevTools.
async function snapshot(win, width, height) {
  const tools = win.webContents.debugger
  tools.attach()
  const metrics = { width, height, deviceScaleFactor: 1, mobile: false }
  await tools.sendCommand('Emulation.setDeviceMetricsOverride', metrics)
  await new Promise((r) => setTimeout(r, 800))
  const { data } = await tools.sendCommand('Page.captureScreenshot', { format: 'png' })
  return Buffer.from(data, 'base64')
}

app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  try {
    const names = fs.readdirSync(out)
    // A clip is shown by its middle frame.
    for (const clip of names.filter((n) => n.endsWith('.mp4')))
      execFileSync('ffmpeg', [
        '-y',
        '-loglevel',
        'error',
        '-ss',
        '3',
        '-i',
        path.join(out, clip),
        '-frames:v',
        '1',
        path.join(out, `.${clip}.jpg`)
      ])
    const pictures = fs
      .readdirSync(out)
      .filter((n) => (n.endsWith('.png') && n !== 'contact.png') || n.endsWith('.mp4.jpg'))
      .sort()
    const cells = pictures
      .map((n) => {
        const label = n.replace(/^\./, '').replace(/\.jpg$/, '')
        return `<figure><img src="${pathToFileURL(path.join(out, n))}"><figcaption>${label}</figcaption></figure>`
      })
      .join('')
    const width = COLUMNS * CELL.width
    const height = Math.ceil(pictures.length / COLUMNS) * CELL.height
    const sheet = path.join(out, '.contact.html')
    fs.writeFileSync(
      sheet,
      `<!doctype html><style>body{margin:0;background:#777;display:grid;
      grid-template-columns:repeat(${COLUMNS},${CELL.width}px);grid-auto-rows:${CELL.height}px;
      font:14px sans-serif;color:#fff}figure{margin:8px;display:flex;flex-direction:column;
      min-height:0;gap:4px}img{flex:1;min-height:0;object-fit:contain}
      figcaption{text-align:center}</style>${cells}`
    )
    const win = new BrowserWindow({
      show: false,
      width,
      height,
      useContentSize: true,
      enableLargerThanScreen: true,
      webPreferences: { offscreen: true }
    })
    await win.loadFile(sheet)
    await win.webContents.executeJavaScript(
      'Promise.all([...document.images].map((i) => i.decode()))'
    )
    await new Promise((r) => setTimeout(r, 1500))
    fs.writeFileSync(path.join(out, 'contact.png'), await snapshot(win, width, height))
    for (const n of fs.readdirSync(out).filter((n) => n.startsWith('.')))
      fs.rmSync(path.join(out, n))
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
