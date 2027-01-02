#!/usr/bin/env node
/**
 * Runs E2E suites one after the other against one app, also after a failure, and names the failed
 * ones at the end. Without names it runs every suite of GROUPS for that app.
 *
 * Usage:
 *   npm run test:e2e:tauri                  # build if needed, run all moved suites (Windows)
 *   npm run test:e2e:tauri -- smoke         # run a single moved suite
 *   npm run test:e2e:tauri -- --no-build    # reuse the existing Tauri e2e binary
 *   npm run test:e2e:ci -- smoke web        # build, run these on the Electron app
 *   ... -- --group=2                        # run one of the workflow's parallel groups
 */
import { spawn, spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { getBackend } from './index.mjs'
import { resolveTauriBinary } from './tauri.mjs'

const here = fileURLToPath(import.meta.url)
const __dirname = path.dirname(here)
const root = path.resolve(__dirname, '../..')

/** The parallel jobs of tauri.yml (`--group=N`), balanced by run time (plus legacy Electron groups). */
export const GROUPS = {
  electron: [
    ['smoke', 'network', 'native', 'preview', 'keep-awake', 'focus'],
    ['web', 'web-bridge', 'close-on-air', 'slide-latency', 'zoom', 'web-snapshot', 'web-sound']
  ],
  tauri: [
    ['dock'],
    ['smoke', 'popout', 'network'],
    ['layouts', 'layout', 'update'],
    ['focus', 'settings', 'clicker'],
    [
      'preview',
      'close-on-air',
      'slide-latency',
      'keep-awake',
      'zoom',
      'new-event',
      'file-paths',
      'tour',
      'native',
      'journey-show',
      'web-bridge',
      'mixer',
      'media-omt',
      'tauri-live',
      'tauri-stream',
      'tauri-busy',
      'tauri-capture-error',
      'tauri-copy',
      'slide-folder'
    ]
  ]
}

/** Suites migrated to e2e/driver/index.mjs, in run order. */
export const MOVED_SUITES = GROUPS.tauri.flat()

/** They drive the real web helper, in visible windows: on GitHub only, else they skip themselves. */
const REAL_WEB = ['web-helper', 'web-canvas', 'web-snapshot', 'web-accounts', 'web-sound']

/**
 * Runs one suite, printing as it goes: a suite that hangs until the job is cancelled still leaves
 * its log.
 */
function runSuite(args, env) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: { ...process.env, ...env }
    })
    child.stdin.end()
    let stdout = ''
    let stderr = ''
    child.stdout.setEncoding('utf8').on('data', (text) => {
      stdout += text
      process.stdout.write(text)
    })
    child.stderr.setEncoding('utf8').on('data', (text) => {
      stderr += text
      process.stderr.write(text)
    })
    child.on('close', (status) => resolve({ status, stdout, stderr }))
  })
}

async function main() {
  const rawArgs = process.argv.slice(2)
  const noBuild = rawArgs.includes('--no-build')
  const showWindows = rawArgs.includes('--show-windows')
  const selected = rawArgs.filter((a) => !a.startsWith('-'))
  const backend = getBackend()
  const groups = GROUPS[backend]
  const group = rawArgs.find((a) => a.startsWith('--group='))?.slice('--group='.length)
  if (group && !groups[group - 1]) {
    console.error(`Unknown group: ${group} (1 to ${groups.length})`)
    process.exit(1)
  }
  const suites = [...(group ? groups[group - 1] : []), ...selected]
  if (suites.length === 0) suites.push(...groups.flat())

  if (backend === 'tauri' && process.platform !== 'win32') {
    console.error('test:e2e:tauri is Windows-only during phase 1.')
    process.exit(1)
  }

  for (const name of suites) {
    const file = path.join(root, 'e2e', `${name}.mjs`)
    if (!fs.existsSync(file)) {
      console.error(`Unknown e2e suite: ${name} (${file} does not exist)`)
      process.exit(1)
    }
  }

  if (backend === 'tauri' && (!noBuild || !fs.existsSync(resolveTauriBinary(process.env)))) {
    const buildRes = spawnSync(
      process.execPath,
      [path.join(root, 'tauri', 'scripts', 'build-e2e.mjs')],
      { cwd: root, stdio: 'inherit' }
    )
    if (buildRes.status !== 0) {
      process.exit(buildRes.status ?? 1)
    }
  }

  const results = []
  for (const name of suites) {
    const file = path.join(root, 'e2e', `${name}.mjs`)
    console.log(`\n=== [${backend}] e2e/${name}.mjs ===`)
    const suiteArgs = [file, `--backend=${backend}`]
    const env = { E2E_BACKEND: backend }
    if (REAL_WEB.includes(name)) env.PPT_ENGINE_FAKE = undefined
    if (showWindows || (process.env.CI && REAL_WEB.includes(name))) suiteArgs.push('--show-windows')
    const start = Date.now()
    const res = await runSuite(suiteArgs, env)
    const durationSec = ((Date.now() - start) / 1000).toFixed(1)

    const okCount = (res.stdout.match(/^ok - /gm) ?? []).length
    const combined = `${res.stdout}\n${res.stderr}`
    const gapMatch = /TAURI_GAP \[[^\]]+\]:[^\r\n]*/.exec(combined)
    const assertMatch = /Error: ASSERT:[^\r\n]*/.exec(combined)
    const pwMatch = /(?:locator|page)\.\w+:[^\r\n]*/.exec(combined)
    const errMatch = /(?:Error|TimeoutError):[^\r\n]*/.exec(combined)
    const reason =
      res.status === 0
        ? (okCount === 0 && /^skip - .*/m.exec(res.stdout)?.[0]) || 'passed'
        : gapMatch?.[0] ||
          assertMatch?.[0] ||
          pwMatch?.[0] ||
          errMatch?.[0] ||
          `exit code ${res.status}`

    results.push({ name, passed: res.status === 0, okCount, durationSec, reason })
  }

  console.log(`\n=== E2E summary (${backend}) ===`)
  for (const r of results) {
    const tag = !r.passed ? 'FAIL' : r.reason === 'passed' ? 'PASS' : 'SKIP'
    console.log(`  [${tag}] e2e/${r.name}.mjs (${r.okCount} ok, ${r.durationSec}s) - ${r.reason}`)
  }
  // Not `process.exit`: it can cut off what is still being written to a pipe.
  if (results.some((r) => !r.passed)) process.exitCode = 1
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === pathToFileURL(here).href
) {
  await main()
}
