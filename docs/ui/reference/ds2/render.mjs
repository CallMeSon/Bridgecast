import { createRequire } from 'module'
import fs from 'fs'
import path from 'path'
const require = createRequire('C:/Users/PC/orca/workspaces/ppt-share/dev/package.json')
const { chromium } = require('playwright')
const [name, w, out] = process.argv.slice(2)
const dir = path.resolve('canvas/project'), tmp = path.resolve('tmp'); fs.mkdirSync(tmp, { recursive: true })
let h = fs.readFileSync(path.join(dir, name), 'utf8').replace('<script src="./support.js"></script>', '')
h = h.replace('href="./untitled.css"', 'href="file:///' + path.resolve('untitled.css').replaceAll(path.sep, '/') + '"')
fs.writeFileSync(path.join(tmp, name), h)
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: +w, height: 900 } })
await p.goto('file:///' + path.join(tmp, name).replaceAll(path.sep, '/'), { waitUntil: 'load' }).catch(e => console.log(e.message))
await p.waitForTimeout(800)
await p.screenshot({ path: out, fullPage: true }); await b.close()
