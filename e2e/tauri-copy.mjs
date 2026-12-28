// `--copy-from-electron` says what it does. A release build has no console, so it speaks in message
// boxes; the e2e build writes the same text to a file, so no box appears during a test.
// Windows, Tauri only. Run: npm run test:e2e:tauri -- tauri-copy
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { resolveTauriBinary } from './driver/tauri.mjs'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-copy-'))
const source = path.join(root, 'electron')
const dest = path.join(root, 'tauri')
const log = path.join(root, 'notices.txt')
fs.mkdirSync(path.join(source, 'decks'), { recursive: true })
fs.writeFileSync(
  path.join(source, 'events.json'),
  JSON.stringify([{ id: 'e1', name: 'Show', deckIds: [] }])
)

let failed = 0
const check = (c, m) => {
  console.log(`${c ? 'ok' : 'FAIL'} - ${m}`)
  if (!c) failed++
}
const copy = () => {
  fs.rmSync(log, { force: true })
  const run = spawnSync(
    resolveTauriBinary(),
    ['--copy-from-electron', '--electron-dir', source, '--data-dir', dest],
    {
      env: { ...process.env, BRIDGECAST_TAURI_QUIET: '1', BRIDGECAST_E2E_NOTICE_LOG: log },
      timeout: 60_000
    }
  )
  const said = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n') : []
  return { code: run.status, said }
}

try {
  const first = copy()
  check(
    first.code === 0 && /^Copying /.test(first.said[0] ?? ''),
    `a copy says it is running (${first.said[0] ?? 'nothing said'})`
  )
  check(
    /^Copied 1 files /.test(first.said[1] ?? '') && first.said.length === 2,
    `then says what it copied (${first.said[1] ?? 'nothing said'})`
  )
  const again = copy()
  check(
    again.code === 1 && /already contains/.test(again.said.at(-1) ?? ''),
    `a copy that cannot run says why (${again.said.at(-1) ?? 'nothing said'})`
  )
} finally {
  fs.rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 })
}
process.exit(failed ? 1 : 0)
