#!/usr/bin/env node
// Client of the harness control API (127.0.0.1 only).
//   node ctl.js <command> [key=value ...]
// e.g.  node ctl.js status
//       node ctl.js open url=https://...
//       node ctl.js key key=Right count=3
//       node ctl.js measure presses=24 resetEvery=12
//       node ctl.js graph-upload file=out/bridgecast-spike-test.pptx
const fs = require('node:fs')
const os = require('node:os')
const path = require('node:path')
const http = require('node:http')

const state = process.env.SPIKE_STATE || path.join(os.homedir(), '.cache', 'bridgecast-office-spike')
const port = Number(process.env.SPIKE_PORT || 9333)
const [cmd, ...rest] = process.argv.slice(2)
if (!cmd) {
  console.error('usage: node ctl.js <command> [key=value ...]')
  process.exit(2)
}
const args = {}
for (const kv of rest) {
  const i = kv.indexOf('=')
  if (i > 0) args[kv.slice(0, i)] = kv.slice(i + 1)
}
const token = fs.readFileSync(path.join(state, 'ctl-token'), 'utf8')
const req = http.request({ host: '127.0.0.1', port, method: 'POST', headers: { 'x-spike-token': token } }, (res) => {
  let b = ''
  res.on('data', (c) => (b += c))
  res.on('end', () => {
    try {
      const j = JSON.parse(b)
      console.log(JSON.stringify(j.ok ? j.result : { error: j.error, code: j.code }, null, 2))
      process.exit(j.ok ? 0 : 1)
    } catch {
      console.error(b)
      process.exit(1)
    }
  })
})
req.on('error', (e) => {
  console.error('harness not reachable:', e.message)
  process.exit(1)
})
req.setTimeout(15 * 60 * 1000)
req.end(JSON.stringify({ cmd, args }))
