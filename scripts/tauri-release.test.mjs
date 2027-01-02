import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { afterEach, beforeEach, expect, it } from 'vitest'
import { assertReleasable, prepareRelease } from './tauri-release.mjs'

// Made once by Tauri's own `signer` with a throwaway key: its public half and the .sig of FILE.
const PUBKEY =
  'dW50cnVzdGVkIGNvbW1lbnQ6IG1pbmlzaWduIHB1YmxpYyBrZXk6IDQ5NUFDM0FDNjJEMjJBNTUKUldSVkt0SmlyTU5hU1NKbVRMY3NWeEl5SXpLZGQxclJmS1JDTG8wRnI5M3V1YXZZZ0l6TFNiak4K'
const SIGNATURE =
  'dW50cnVzdGVkIGNvbW1lbnQ6IHNpZ25hdHVyZSBmcm9tIHRhdXJpIHNlY3JldCBrZXkKUlVSVkt0SmlyTU5hU1ZEVDhEK0FXTG03VXZLdm5OZytieUx2RnduMjVpTGJjbXZUUUtyb0xuQy9MQlRhUmNlODV0WUdYelExQzRCSjEvS3pZaTJMNjlzeVA4SXhrd2FHbndJPQp0cnVzdGVkIGNvbW1lbnQ6IHRpbWVzdGFtcDoxNzk4ODc3MDgxCWZpbGU6QnJpZGdlY2FzdCBUYXVyaV8wLjIuMF94NjQtc2V0dXAuZXhlCXZlcnNpb246MC4yLjAKZ2FneXpUNlpnSUs3VUltZlRyUE5QZERobFRlMjluU0RQdzJ3OEo3VHQ0ZzBUamVkQllZQ1RLMndBOUtGUUpKVDlEUnZFUG5PK1l1ZjVxMlRwcjBGQmc9PQo='
const FILE = 'Bridgecast Tauri_0.2.0_x64-setup.exe'
const notes = 'Bridgecast Tauri 0.2.0 is new.\n'

let dir
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bc-tauri-release-'))
  fs.writeFileSync(path.join(dir, FILE), 'throwaway installer')
  fs.writeFileSync(path.join(dir, `${FILE}.sig`), SIGNATURE)
})
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }))

const prepare = (pubkey = PUBKEY, version = '0.2.0') =>
  prepareRelease(dir, {
    conf: { version, productName: 'Bridgecast Tauri', plugins: { updater: { pubkey } } },
    notes,
    repo: 'CallMeSon/Bridgecast'
  })

it('a signed installer gets a feed whose address is the name that GitHub gives the file', () => {
  prepare()
  const name = 'Bridgecast.Tauri_0.2.0_x64-setup.exe'
  expect(fs.readdirSync(dir).sort()).toEqual([name, `${name}.sig`, 'latest-tauri.json'])
  const feed = JSON.parse(fs.readFileSync(path.join(dir, 'latest-tauri.json'), 'utf8'))
  expect(feed).toEqual({
    version: '0.2.0',
    notes,
    pub_date: expect.stringMatching(/^\d{4}-\d\d-\d\dT[\d:.]+Z$/),
    platforms: {
      'windows-x86_64': {
        signature: SIGNATURE,
        url: `https://github.com/CallMeSon/Bridgecast/releases/download/tauri-v0.2.0/${name}`
      }
    }
  })
})

it('a signature that names another version is refused', () => {
  const other = FILE.replace('0.2.0', '0.2.1')
  fs.renameSync(path.join(dir, FILE), path.join(dir, other))
  fs.renameSync(path.join(dir, `${FILE}.sig`), path.join(dir, `${other}.sig`))
  expect(() => prepare(PUBKEY, '0.2.1')).toThrow('does not name version 0.2.1')
})

it('a changed byte, a changed signed comment and another key are refused', () => {
  const refused = /not signed with the key/
  const conf = JSON.parse(fs.readFileSync('tauri/src-tauri/tauri.conf.json', 'utf8'))
  expect(() => prepare(conf.plugins.updater.pubkey)).toThrow(refused)

  const text = Buffer.from(SIGNATURE, 'base64').toString()
  const comment = Buffer.from(text.replace('version:0.2.0', 'version:0.3.0')).toString('base64')
  fs.writeFileSync(path.join(dir, `${FILE}.sig`), comment)
  expect(() => prepare()).toThrow(refused)

  fs.writeFileSync(path.join(dir, `${FILE}.sig`), SIGNATURE)
  fs.writeFileSync(path.join(dir, FILE), 'throwaway installeR')
  expect(() => prepare()).toThrow(refused)
  expect(fs.readdirSync(dir)).not.toContain('latest-tauri.json')
})

it('only main, a new version and notes that name it may be released', () => {
  const good = { ref: 'refs/heads/main', version: '0.2.0', notes, taken: ['v0.2.0', ''] }
  expect(() => assertReleasable(good)).not.toThrow()
  const stops = (change, why) => expect(() => assertReleasable({ ...good, ...change })).toThrow(why)
  stops({ ref: 'refs/heads/release/tauri-0.2.0' }, /from main only/)
  stops({ taken: ['v0.6.1', 'tauri-v0.2.0'] }, /tauri-v0\.2\.0 exists already/)
  stops({ version: '0.2.1' }, /RELEASE_NOTES\.md/)
})

it('the committed notes name the committed version', () => {
  const { version } = JSON.parse(fs.readFileSync('tauri/src-tauri/tauri.conf.json', 'utf8'))
  const committed = fs.readFileSync('tauri/RELEASE_NOTES.md', 'utf8')
  assertReleasable({ ref: 'refs/heads/main', version, notes: committed, taken: [] })
})
