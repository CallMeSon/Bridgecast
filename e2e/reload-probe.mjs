// THROWAWAY: a reload while a page is still loading, as after a helper restart (#232).
import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import * as readline from 'node:readline'
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
let after = 0
const server = http.createServer(async (req, res) => {
  // `slow`: the document itself comes late; else its picture does.
  if (req.url === '/slow') await sleep(1500)
  if (req.url === '/late.png') { await sleep(1500); return res.writeHead(404).end() }
  res.writeHead(200, { 'content-type': 'text/html' }).end('<!doctype html><title>x</title><img src=/late.png>hello')
})
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const child = spawn('native/web-bridge/bin/Release/net48/web-bridge.exe', ['--user-data', fs.mkdtempSync(path.join(os.tmpdir(), 'rl-'))])
const waiting = new Map()
let t0 = 0
readline.createInterface({ input: child.stdout }).on('line', (l) => {
  const m = JSON.parse(l)
  if (m.event === 'status') console.log(`   ${Date.now() - t0} ms ${m.deckId}: ${m.status} ${m.message ?? ''}`)
  waiting.get(m.id)?.(m); waiting.delete(m.id)
})
readline.createInterface({ input: child.stderr }).on('line', (l) => l.includes('navigation') && console.log('   ', l))
let id = 0
const ask = (cmd, args = {}) => new Promise((r) => { waiting.set(++id, r); child.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n') })
for (const [name, wait] of [['slow', 0], ['slow', 500], ['doc', 0], ['doc', 300]]) {
  const deckId = `${name}-${wait}`
  console.log(`== ${name}, reload ${wait} ms after open`)
  t0 = Date.now()
  await ask('open', { deckId, url: `http://127.0.0.1:${server.address().port}/${name}`, width: 800, height: 600, x: -8000, y: 0, profile: 'default', zoom: 1 })
  await sleep(wait)
  await ask('reload', { deckId })
  await sleep(6000)
}
child.stdin.end(); await sleep(1000); child.kill(); process.exit(0)
