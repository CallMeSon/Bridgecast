// THROWAWAY (branch measure/snapshot): where a slow snapshot spends its time, and which pings go lost.
import { spawn } from 'node:child_process'
import * as fs from 'node:fs'
import * as http from 'node:http'
import * as os from 'node:os'
import * as path from 'node:path'
import * as readline from 'node:readline'
const page = `<!doctype html><title>Noise</title><style>body{margin:0}</style><canvas id=c></canvas><script>
c.width = innerWidth; c.height = innerHeight
const x = c.getContext('2d'), p = x.createImageData(c.width, c.height)
for (let i = 0; i < p.data.length; i += 65536) crypto.getRandomValues(new Uint8Array(p.data.buffer, i, Math.min(65536, p.data.length - i)))
for (let i = 3; i < p.data.length; i += 4) p.data[i] = 255
x.putImageData(p, 0, 0)
setInterval(() => { x.fillRect(Date.now() % 900, 0, 20, 20) }, 33)
</script>`
const server = http.createServer((_, r) => r.writeHead(200, { 'content-type': 'text/html' }).end(page))
await new Promise((r) => server.listen(0, '127.0.0.1', r))
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
for (const mode of ['short', 'long'])
  for (const [width, height] of [[1920, 1080], [3840, 2160]]) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'snap-'))
    const child = spawn('native/web-bridge/bin/Release/net48/web-bridge.exe', ['--user-data', dir], { env: { ...process.env, SNAP: mode } })
    const waiting = new Map()
    let ready = false
    readline.createInterface({ input: child.stdout }).on('line', (l) => {
      const m = JSON.parse(l)
      if (m.status === 'ready') ready = true
      waiting.get(m.id)?.(m)
      waiting.delete(m.id)
    })
    readline.createInterface({ input: child.stderr }).on('line', (l) => l.startsWith('SNAP') && console.log('   ', l))
    let id = 0
    const ask = (cmd, args = {}) => new Promise((r) => { waiting.set(++id, r); child.stdin.write(JSON.stringify({ id, cmd, ...args }) + '\n') })
    console.log(`== ${mode} ${width}x${height}`)
    await ask('open', { deckId: 'a', url: `http://127.0.0.1:${server.address().port}/`, width, height, x: -8000, y: 0, profile: 'default', zoom: 1 })
    while (!ready) await sleep(50)
    await sleep(2000)
    for (let n = 0; n < 3; n++) {
      const t = Date.now()
      let over = false
      const shot = ask('snapshot', { deckId: 'a' }).then((m) => { over = true; console.log(`  snapshot ${Date.now() - t} ms, ${(m.png?.length ?? 0) >> 10} KB of text`) })
      const mute = Date.now()
      const muted = ask('setMuted', { deckId: 'a', muted: true }).then(() => console.log(`  a command after it waited ${Date.now() - mute} ms`))
      const pings = []
      while (!over) {
        const p = { at: Date.now() - t }
        pings.push(p)
        ask('ping').then(() => (p.took = Date.now() - t - p.at))
        await sleep(200)
      }
      await Promise.all([shot, muted, sleep(1000)])
      console.log(`  pings ${pings.length}, lost ${pings.filter((p) => p.took === undefined).length}, slowest ${Math.max(...pings.map((p) => p.took ?? 0))} ms`)
    }
    child.stdin.end()
    await sleep(1500)
    child.kill()
  }
server.close()
process.exit(0)
