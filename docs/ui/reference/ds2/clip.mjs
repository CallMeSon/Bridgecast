import { createRequire } from 'module'
import fs from 'fs'
import path from 'path'
const require = createRequire('C:/Users/PC/orca/workspaces/ppt-share/dev/package.json')
const { chromium } = require('playwright')
const [name, out] = process.argv.slice(2)
let h = fs.readFileSync(path.resolve('canvas/project', name), 'utf8').replace('<script src="./support.js"></script>', '')
h = h.replace('href="/_blob/7e05feeb767b84167ecdab711c60f6ec"', 'href="file:///' + path.resolve('untitled.css').replaceAll(path.sep, '/') + '"')
const tmp = path.resolve('tmp'); fs.mkdirSync(tmp, { recursive: true }); fs.writeFileSync(path.join(tmp, name), h)
const b = await chromium.launch(); const p = await b.newPage({ viewport: { width: 1440, height: 900 } })
await p.goto('file:///' + path.join(tmp, name).replaceAll(path.sep, '/'), { waitUntil: 'load' }); await p.waitForTimeout(600)
const el = p.locator('text=Single tab: close and add').first(); const bb = await el.boundingBox()
await p.screenshot({ path: out, fullPage: true, clip: { x: 0, y: bb.y - 60, width: 1440, height: 480 } }); await b.close()
