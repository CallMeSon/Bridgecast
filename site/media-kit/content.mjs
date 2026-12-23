/* eslint-disable @typescript-eslint/explicit-function-return-type */
// Draws the demo events: PDF decks, key visuals and one video loop, all from code.
// Everything here is invented. Run with Electron (and ffmpeg on PATH):
//   electron site/media-kit/content.mjs <out folder> <node_modules holding the @fontsource fonts>
import { app, BrowserWindow } from 'electron'
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { pathToFileURL } from 'node:url'

const [out, fontModules] = process.argv.slice(-2).map((p) => path.resolve(p))
const work = path.join(out, '.work')

// All SIL Open Font License.
const FONTS = [
  ['Bricolage', 'bricolage-grotesque', [500, 800]],
  ['Space', 'space-grotesk', [400, 700]],
  ['Instrument', 'instrument-serif', [400]],
  ['DM', 'dm-sans', [400, 600]],
  ['Fraunces', 'fraunces', [400, 600]]
]
const fontCss = FONTS.flatMap(([family, pkg, weights]) =>
  weights.map((w) => {
    const file = path.join(
      fontModules,
      '@fontsource',
      pkg,
      'files',
      `${pkg}-latin-${w}-normal.woff2`
    )
    if (!fs.existsSync(file)) throw new Error(`font file missing: ${file}`)
    return `@font-face{font-family:${family};font-weight:${w};src:url(${pathToFileURL(file)})}`
  })
).join('')

const BASE = `${fontCss}
*{margin:0;padding:0;box-sizing:border-box}
html,body{-webkit-print-color-adjust:exact;print-color-adjust:exact}
.s{position:relative;overflow:hidden;width:var(--w);height:var(--h);break-after:page}
.s>*{position:absolute}
.s svg.bg{left:0;top:0;width:100%;height:100%}
h1,h2,h3,p{font-weight:inherit}`

const page = (w, h, css, body) => `<!doctype html><meta charset="utf-8"><style>
:root{--w:${w}px;--h:${h}px}@page{size:${w}px ${h}px;margin:0}${BASE}${css}</style>${body}`

const slides = (list) => list.map((s) => `<section class="s">${s}</section>`).join('')
const svg = (w, h, inner) => `<svg class="bg" viewBox="0 0 ${w} ${h}">${inner}</svg>`
const at = (x, y, style, text) => `<div style="left:${x}px;top:${y}px;${style}">${text}</div>`

// ---- Opening: dusk over hills ----
const sunset = (cx, cy) =>
  svg(
    1920,
    1080,
    `<defs><linearGradient id="sky" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0" stop-color="#2a1140"/><stop offset=".55" stop-color="#8a2f5f"/>
      <stop offset="1" stop-color="#ff8a5b"/></linearGradient></defs>
     <rect width="1920" height="1080" fill="url(#sky)"/>
     ${[520, 410, 310].map((r, i) => `<circle cx="${cx}" cy="${cy}" r="${r}" fill="#ffc857" opacity="${0.08 + i * 0.06}"/>`).join('')}
     <circle cx="${cx}" cy="${cy}" r="220" fill="#ffd27a"/>
     <path d="M0 830C300 720 520 760 820 850S1420 930 1920 760V1080H0Z" fill="#5b1f55"/>
     <path d="M0 940C380 850 700 1010 1080 940S1620 850 1920 920V1080H0Z" fill="#2a1140"/>`
  )
const OPENING = page(
  1920,
  1080,
  `body{font-family:Bricolage;font-weight:500;color:#fff4e6}
   .t{font-weight:800;letter-spacing:-.02em;line-height:.95}`,
  slides([
    sunset(1440, 640) +
      at(130, 150, 'font-size:40px;color:#ffc857', '14 May 2027 · Lanternhouse Hall') +
      `<h1 class="t" style="left:122px;top:230px;font-size:220px">Fernlight<br>Summit</h1>` +
      at(130, 700, 'font-size:52px', 'Ideas for brighter towns'),
    sunset(1720, 900) +
      `<h2 class="t" style="left:0;width:1920px;top:110px;text-align:center;font-size:140px">Today</h2>` +
      [
        ['09:00', 'Welcome'],
        ['09:30', 'Small lights, long streets'],
        ['11:00', 'Who owns the night?'],
        ['17:30', 'Lanterns on the quay']
      ]
        .map(
          ([t, n], i) =>
            at(130, 320 + i * 118, 'font-size:60px;color:#ffc857', t) +
            at(390, 320 + i * 118, 'font-size:60px', n)
        )
        .join(''),
    sunset(960, 930) +
      `<h2 class="t" style="left:0;right:0;top:170px;text-align:center;font-size:130px">Make yourself<br>at home</h2>` +
      at(
        0,
        500,
        'width:1920px;text-align:center;font-size:52px',
        'Coffee in the atrium · Quiet room on level 2'
      )
  ])
)

// ---- Keynote: night streets, one lime accent ----
const street = svg(
  1920,
  1080,
  `<rect width="1920" height="1080" fill="#0b1026"/>
   ${Array.from({ length: 9 }, (_, i) => {
     const x = 1180 + i * 92
     const y = 860 - i * 74
     return `<circle cx="${x}" cy="${y}" r="${70 - i * 5}" fill="#d7ff4f" opacity=".12"/><circle cx="${x}" cy="${y}" r="${16 - i}" fill="#d7ff4f"/>`
   }).join('')}
   <path d="M1060 1080L1900 200" stroke="#2a3466" stroke-width="6" fill="none"/>`
)
const flat = `<div style="inset:0;background:#0b1026"></div>`
const bars = [
  ['17h', 38],
  ['18h', 62],
  ['19h', 91],
  ['20h', 74],
  ['21h', 45]
]
  .map(([h, v], i) => {
    const x = 160 + i * 330
    const height = v * 6.2
    const lit = v === 91
    return `<rect x="${x}" y="${920 - height}" width="230" height="${height}" rx="14" fill="${lit ? '#d7ff4f' : '#27315f'}"/>
      <text x="${x + 115}" y="${895 - height}" text-anchor="middle" font-size="52" fill="${lit ? '#d7ff4f' : '#aab3e0'}">${v}</text>
      <text x="${x + 115}" y="990" text-anchor="middle" font-size="44" fill="#aab3e0">${h}</text>`
  })
  .join('')
const KEYNOTE = page(
  1920,
  1080,
  `body{font-family:Space;color:#f4f6ff}.t{font-weight:700;letter-spacing:-.03em;line-height:1}
   .lime{color:#d7ff4f}.dim{color:#aab3e0}`,
  slides([
    street +
      at(130, 160, 'font-size:40px', '<span class="lime">Keynote</span>') +
      `<h1 class="t" style="left:124px;top:270px;font-size:170px">Small lights,<br>long streets</h1>` +
      at(130, 760, 'font-size:48px', 'Juniper Vale <span class="dim">· street designer</span>'),
    flat +
      `<div class="t lime" style="left:110px;top:90px;font-size:560px">62%</div>` +
      `<p style="left:140px;top:690px;width:1500px;font-size:76px;line-height:1.15">of evening walks stay within ten minutes of home</p>` +
      at(
        140,
        940,
        'font-size:34px',
        '<span class="dim">Demo figure, invented for this event</span>'
      ),
    flat +
      `<h2 class="t" style="left:150px;top:100px;font-size:96px">Evening footfall peaks at <span class="lime">19:00</span></h2>` +
      svg(1920, 1080, `<g font-family="Space">${bars}</g>`),
    flat +
      `<h2 class="t" style="left:150px;top:110px;font-size:100px">Three things for Monday</h2>` +
      [
        'Walk one street after dark',
        'Light the crossing, not the sky',
        'Ask who turned back, and why'
      ]
        .map(
          (t, i) =>
            at(150, 370 + i * 190, 'font-size:110px', `<span class="t lime">${i + 1}</span>`) +
            at(300, 400 + i * 190, 'font-size:70px', t)
        )
        .join(''),
    street +
      `<p class="t" style="left:130px;top:250px;width:1200px;font-size:104px;line-height:1.1">A street feels safe when someone has <span class="lime">thought about it.</span></p>` +
      at(130, 800, 'font-size:44px', '<span class="dim">Juniper Vale</span>')
  ])
)

// ---- Panel: editorial cream and tomato ----
const arches = (x) =>
  svg(
    1920,
    1080,
    `<rect width="1920" height="1080" fill="#f4efe6"/>
     <path d="M${x} 1080V520a300 300 0 0 1 600 0V1080Z" fill="#e4572e"/>
     <path d="M${x + 100} 1080V560a200 200 0 0 1 400 0V1080Z" fill="#1c1b3a"/>
     <circle cx="${x + 370}" cy="500" r="62" fill="#ffd166"/>`
  )
const cream = `<div style="inset:0;background:#f4efe6"></div>`
const people = [
  ['TM', 'Theo Marrowby', 'Market organiser', '#e4572e'],
  ['IQ', 'Ines Quillfeather', 'Night bus planner', '#1c1b3a'],
  ['RT', 'Ravi Thistlewood', 'Library director', '#2f7d6d'],
  ['NB', 'Nadia Brightwater', 'Moderator', '#c98a12']
]
const PANEL = page(
  1920,
  1080,
  `body{font-family:DM;color:#1c1b19}.t{font-family:Instrument;line-height:.95;letter-spacing:-.01em}`,
  slides([
    arches(1180) +
      at(130, 160, 'font-size:40px;font-weight:600;color:#e4572e', 'Panel · 11:00') +
      `<h1 class="t" style="left:122px;top:260px;width:1000px;font-size:250px">Who owns<br>the night?</h1>` +
      at(130, 850, 'font-size:44px', 'Four views on a town after ten'),
    cream +
      `<h2 class="t" style="left:130px;top:100px;font-size:140px">On stage</h2>` +
      people
        .map(([ini, name, role, c], i) => {
          const x = 130 + i * 430
          return (
            at(
              x,
              370,
              `width:300px;height:300px;border-radius:50%;background:${c};color:#f4efe6;font:130px/300px Instrument;text-align:center`,
              ini
            ) +
            at(x - 40, 720, 'width:380px;text-align:center;font-size:40px;font-weight:600', name) +
            at(x - 40, 790, 'width:380px;text-align:center;font-size:34px;color:#6b665c', role)
          )
        })
        .join(''),
    arches(1340) +
      at(130, 170, 'font-size:40px;font-weight:600;color:#e4572e', 'Question one') +
      `<h2 class="t" style="left:122px;top:290px;width:1150px;font-size:190px">What should stay open past ten?</h2>`,
    `<div style="inset:0;background:#e4572e"></div>` +
      `<h2 class="t" style="left:130px;top:260px;font-size:290px;color:#f4efe6">Your turn</h2>` +
      at(136, 660, 'font-size:56px;color:#1c1b19', 'Questions from the floor')
  ])
)

// ---- Programme: paper, teal, a timetable ----
const paper = `<div style="inset:0;background:#fbfaf6"></div><div style="left:0;top:0;width:40px;height:1080px;background:#0f766e"></div>`
const timetable = (title, rows) =>
  paper +
  `<h2 style="left:150px;top:100px;font:600 110px Fraunces">${title}</h2>` +
  rows
    .map(
      ([time, what, where], i) =>
        `<div style="left:150px;top:${330 + i * 170}px;width:1620px;height:2px;background:#cfd8d4"></div>` +
        at(150, 365 + i * 170, 'font:600 60px Fraunces;color:#0f766e', time) +
        at(520, 365 + i * 170, 'font-size:60px', what) +
        at(1400, 378 + i * 170, 'width:370px;text-align:right;font-size:40px;color:#5d6b66', where)
    )
    .join('')
const PROGRAMME = page(
  1920,
  1080,
  `body{font-family:DM;color:#14211d}`,
  slides([
    `<div style="inset:0;background:#0f766e"></div>` +
      svg(
        1920,
        1080,
        `<g fill="none" stroke="#7fd1c2" stroke-width="3" opacity=".55">${Array.from({ length: 9 }, (_, i) => `<circle cx="1620" cy="960" r="${120 + i * 90}"/>`).join('')}</g>`
      ) +
      `<h1 style="left:130px;top:240px;font:600 230px Fraunces;color:#fbfaf6">Programme</h1>` +
      at(140, 560, 'font-size:52px;color:#d5efe9', 'Fernlight Summit · 14 May 2027'),
    timetable('Morning', [
      ['09:00', 'Welcome', 'Main hall'],
      ['09:30', 'Small lights, long streets', 'Main hall'],
      ['10:30', 'Coffee', 'Atrium'],
      ['11:00', 'Who owns the night?', 'Main hall']
    ]),
    timetable('Afternoon', [
      ['13:30', 'Street walk', 'North door'],
      ['15:00', 'Workshops', 'Level 2'],
      ['16:30', 'What we will try', 'Main hall'],
      ['17:30', 'Lanterns on the quay', 'Outside']
    ])
  ])
)

// ---- Awards: wide LED wall, 2520x1080 ----
const GOLD = '#e8b75a'
const leaves = (cx) =>
  Array.from({ length: 12 }, (_, i) => {
    const a = -165 + i * 30
    return `<path transform="translate(${cx} 540) rotate(${a}) translate(470 0) rotate(35)" d="M-70 0Q0-42 70 0Q0 42-70 0Z" fill="${GOLD}" opacity="${i % 2 ? 0.35 : 0.8}"/>`
  }).join('')
const night = (decor) =>
  svg(2520, 1080, `<rect width="2520" height="1080" fill="#0e0c09"/>${decor}`)
const centred = (top, style, text) => at(0, top, `width:2520px;text-align:center;${style}`, text)
const frame = night(
  `<rect x="60" y="60" width="2400" height="960" fill="none" stroke="${GOLD}" stroke-width="3" opacity=".6"/>`
)
const AWARDS = page(
  2520,
  1080,
  `body{font-family:Fraunces;color:#f7ecd6}`,
  slides([
    night(leaves(1260)) +
      centred(330, `font-size:60px;color:${GOLD}`, 'Copperleaf') +
      centred(430, 'font-size:170px;font-weight:600;line-height:1', 'Awards Night'),
    frame +
      centred(280, `font-size:64px;color:${GOLD}`, 'Best small venue') +
      centred(420, 'font-size:230px;font-weight:600', 'The nominees') +
      centred(750, 'font-size:56px', 'Glasshouse Kitchen · The Paper Boat · Room Nine'),
    night(leaves(420) + leaves(2100)) +
      centred(330, `font-size:60px;color:${GOLD}`, 'And the winner is') +
      centred(440, 'font-size:150px;font-weight:600;line-height:1.05', 'Glasshouse<br>Kitchen'),
    frame +
      centred(400, 'font-size:200px;font-weight:600', 'Thank you') +
      centred(680, `font-size:52px;color:${GOLD}`, 'See you next spring')
  ])
)

// ---- Small decks and key visuals for the other events on Home ----
const cover = (w, h, bg, fg, accent, title, sub) =>
  svg(
    w,
    h,
    `<rect width="${w}" height="${h}" fill="${bg}"/>
     <circle cx="${w * 0.84}" cy="${h * 0.2}" r="${h * 0.42}" fill="${accent}"/>
     <path d="M0 ${h * 0.82}Q${w * 0.3} ${h * 0.66} ${w * 0.6} ${h * 0.84}T${w} ${h * 0.78}V${h}H0Z" fill="${accent}" opacity=".45"/>`
  ) +
  at(140, h * 0.3, `width:${w * 0.62}px;font:800 170px/1 Bricolage;color:${fg}`, title) +
  at(146, h * 0.3 + 390, `font:500 52px Bricolage;color:${fg}`, sub)

const EVENTS_HOME = {
  quarry: ['#e9f2ec', '#123d2c', '#8fc9a8', 'Town Hall<br>Meeting', 'Quarry Lane · 3 June 2027'],
  salt: ['#0c2a43', '#e8f4ff', '#3fa7d6', 'Saltmarsh<br>Film Weekend', 'Three days of short films'],
  copper: ['#0e0c09', '#f7ecd6', '#6d5326', 'Copperleaf<br>Awards', 'Tonight · 19:00']
}

// ---- Key visuals ----
const KV_FERN = page(
  1920,
  1080,
  `body{font-family:Bricolage;font-weight:500;color:#eafff4}`,
  slides([
    svg(
      1920,
      1080,
      `<rect width="1920" height="1080" fill="#062a26"/>
       ${Array.from({ length: 15 }, (_, i) => {
         const a = -84 + i * 12
         return `<g transform="translate(960 1180) rotate(${a})"><path d="M0 -380Q70 -640 0 -940Q-70 -640 0 -380Z" fill="${i % 2 ? '#1f8a70' : '#57d6a4'}" opacity="${i % 2 ? 0.55 : 0.28}"/></g>`
       }).join('')}
       <circle cx="960" cy="1180" r="360" fill="#062a26"/><circle cx="960" cy="1180" r="250" fill="#ffd166"/>`
    ) +
      at(
        0,
        190,
        'width:1920px;text-align:center;font:800 190px/1 Bricolage;letter-spacing:-.02em',
        'Fernlight Summit'
      ) +
      at(
        0,
        420,
        'width:1920px;text-align:center;font-size:52px;color:#9fe8c9',
        '14 May 2027 · Lanternhouse Hall'
      )
  ])
)

const videoPage = `<!doctype html><meta charset="utf-8"><style>${fontCss}</style>
<canvas width="1920" height="1080"></canvas><script>
const c = document.querySelector('canvas'), g = c.getContext('2d')
// One loop is 8 s: every motion is a whole number of turns, so the clip joins up.
window.frame = async (t) => {
  await document.fonts.load('800 180px Bricolage')
  await document.fonts.load('500 52px Bricolage')
  const p = (t / 8) * Math.PI * 2
  const bg = g.createLinearGradient(0, 0, 0, 1080)
  bg.addColorStop(0, '#04161f'); bg.addColorStop(1, '#0a3b34')
  g.fillStyle = bg; g.fillRect(0, 0, 1920, 1080)
  const colors = ['#57d6a4', '#2bb3c0', '#ffd166', '#8a7dff', '#57d6a4']
  colors.forEach((color, i) => {
    g.beginPath()
    for (let x = -20; x <= 1940; x += 20) {
      const y = 640 + i * 75 + Math.sin(x / 260 + p + i * 1.3) * 90 + Math.sin(x / 130 - p * 2 + i) * 28
      x < 0 ? g.moveTo(x, y) : g.lineTo(x, y)
    }
    g.strokeStyle = color; g.lineWidth = 46; g.globalAlpha = 0.16; g.stroke()
    g.lineWidth = 5; g.globalAlpha = 0.9; g.stroke()
  })
  for (let i = 0; i < 90; i++) {
    const x = (i * 211.7) % 1920
    const y = (i * 97.3) % 620
    g.globalAlpha = 0.2 + 0.7 * Math.max(0, Math.sin(p * ((i % 3) + 1) + i))
    g.fillStyle = '#fff6d6'
    g.beginPath(); g.arc(x, y, (i % 4) + 2, 0, 7); g.fill()
  }
  g.globalAlpha = 1
  g.textAlign = 'center'; g.fillStyle = '#eafff4'
  g.font = '800 180px Bricolage'; g.fillText('Fernlight Summit', 960, 350)
  g.font = '500 52px Bricolage'; g.fillStyle = '#9fe8c9'; g.fillText('We start in a moment', 960, 450)
  return c.toDataURL('image/jpeg', 0.95)
}
</script>`

async function open(name, html, width, height) {
  const file = path.join(work, `${name}.html`)
  fs.writeFileSync(file, html)
  const win = new BrowserWindow({
    show: false,
    width,
    height,
    useContentSize: true,
    enableLargerThanScreen: true,
    webPreferences: { offscreen: true }
  })
  await win.loadFile(file)
  await win.webContents.executeJavaScript('document.fonts.ready.then(() => true)')
  return win
}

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

async function pdf(file, html) {
  const win = await open(path.basename(file, '.pdf'), html, 1280, 720)
  const data = await win.webContents.printToPDF({ preferCSSPageSize: true, printBackground: true })
  fs.writeFileSync(path.join(out, file), data)
  win.destroy()
}

async function png(file, html, width, height) {
  const win = await open(path.basename(file, '.png'), html, width, height)
  await new Promise((r) => setTimeout(r, 800))
  fs.writeFileSync(path.join(out, file), await snapshot(win, width, height))
  win.destroy()
}

async function video(file) {
  const frames = path.join(work, 'frames')
  fs.mkdirSync(frames, { recursive: true })
  const win = await open('video', videoPage, 1280, 720)
  for (let i = 0; i < 240; i++) {
    const url = await win.webContents.executeJavaScript(`window.frame(${i / 30})`)
    fs.writeFileSync(
      path.join(frames, `${String(i).padStart(4, '0')}.jpg`),
      Buffer.from(url.slice(url.indexOf(',') + 1), 'base64')
    )
  }
  win.destroy()
  // A soft chord with a slow pulse, so the level meter has something real to show.
  const sound =
    '0.20*sin(2*PI*220*t)*(0.65+0.35*sin(2*PI*0.75*t))+0.13*sin(2*PI*277.18*t)*(0.7+0.3*sin(2*PI*0.5*t))' +
    '+0.11*sin(2*PI*329.63*t)+0.30*sin(2*PI*110*t)*exp(-5*mod(t\\,0.5))'
  execFileSync(
    'ffmpeg',
    [
      '-y',
      '-loglevel',
      'error',
      '-stream_loop',
      '7',
      '-framerate',
      '30',
      '-i',
      path.join(frames, '%04d.jpg'),
      '-f',
      'lavfi',
      '-i',
      `aevalsrc=${sound}|${sound}:s=48000:d=64`,
      '-c:v',
      'libx264',
      '-crf',
      '18',
      '-pix_fmt',
      'yuv420p',
      '-c:a',
      'aac',
      '-b:a',
      '160k',
      '-shortest',
      '-movflags',
      '+faststart',
      path.join(out, file)
    ],
    { stdio: 'inherit' }
  )
}

app.commandLine.appendSwitch('force-device-scale-factor', '1')
app.on('window-all-closed', () => {})
app.whenReady().then(async () => {
  try {
    fs.mkdirSync(work, { recursive: true })
    await pdf('Opening.pdf', OPENING)
    await pdf('Keynote.pdf', KEYNOTE)
    await pdf('Panel.pdf', PANEL)
    await pdf('Programme.pdf', PROGRAMME)
    await pdf('Awards.pdf', AWARDS)
    await png('Fernlight key visual.png', KV_FERN, 1920, 1080)
    for (const [key, [bg, fg, accent, title, sub]] of Object.entries(EVENTS_HOME)) {
      const [w, h] = key === 'copper' ? [2520, 1080] : [1920, 1080]
      const html = page(w, h, '', slides([cover(w, h, bg, fg, accent, title, sub)]))
      await png(`${key} key visual.png`, html, w, h)
      if (key !== 'copper') await pdf(`${key === 'quarry' ? 'Welcome' : 'Screenings'}.pdf`, html)
    }
    await video('Bumper loop.mp4')
    fs.rmSync(work, { recursive: true, force: true })
    app.exit(0)
  } catch (error) {
    console.error(error)
    app.exit(1)
  }
})
