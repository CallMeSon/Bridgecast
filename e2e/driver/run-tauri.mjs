#!/usr/bin/env node
/**
 * Runs every E2E suite moved onto the shared driver against the Tauri 2 app (Windows).
 *
 * Never skips silently: each suite runs with E2E_BACKEND=tauri and either passes or fails
 * with its exact reason (including TAURI_GAP errors for features not yet ported).
 *
 * Usage:
 *   npm run test:e2e:tauri                  # build if needed, run all moved suites
 *   npm run test:e2e:tauri -- smoke         # run a single moved suite
 *   npm run test:e2e:tauri -- --no-build    # reuse the existing Tauri e2e binary
 *   npm run test:e2e:tauri -- --shard=2     # run one of the workflow's parallel groups
 */
import { spawn, spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { resolveTauriBinary } from './tauri.mjs'

const here = fileURLToPath(import.meta.url)
const __dirname = path.dirname(here)
const root = path.resolve(__dirname, '../..')

/** The parallel jobs of .github/workflows/tauri.yml (`--shard=N`), balanced by run time. */
export const SHARDS = [
  ['smoke', 'soak'],
  ['popout', 'dock'],
  ['layouts', 'layout'],
  [
    'preview',
    'close-on-air',
    'slide-latency',
    'keep-awake',
    'zoom',
    'settings',
    'new-event',
    'file-paths',
    'tour',
    'network',
    'clicker',
    'native',
    'update',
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

/** Suites migrated to e2e/driver/index.mjs, in run order. */
export const MOVED_SUITES = SHARDS.flat()

/**
 * Runs one suite, printing as it goes: a suite that hangs until the job is cancelled still leaves
 * its log.
 */
function runSuite(args) {
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      cwd: root,
      env: { ...process.env, E2E_BACKEND: 'tauri' }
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
  const shard = rawArgs.find((a) => a.startsWith('--shard='))?.slice('--shard='.length)
  if (shard && !SHARDS[shard - 1]) {
    console.error(`Unknown shard: ${shard} (1 to ${SHARDS.length})`)
    process.exit(1)
  }
  const suites = selected.length > 0 ? selected : shard ? SHARDS[shard - 1] : MOVED_SUITES

  if (process.platform !== 'win32') {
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

  const bin = resolveTauriBinary(process.env)
  if (!noBuild || !fs.existsSync(bin)) {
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
    console.log(`\n=== [tauri] e2e/${name}.mjs ===`)
    const suiteArgs = [file, '--backend=tauri']
    if (showWindows) suiteArgs.push('--show-windows')
    const start = Date.now()
    const res = await runSuite(suiteArgs)
    const durationSec = ((Date.now() - start) / 1000).toFixed(1)

    const okCount = (res.stdout.match(/^ok - /gm) ?? []).length
    const combined = `${res.stdout}\n${res.stderr}`
    const gapMatch = /TAURI_GAP \[[^\]]+\]:[^\r\n]*/.exec(combined)
    const assertMatch = /Error: ASSERT:[^\r\n]*/.exec(combined)
    const pwMatch = /(?:locator|page)\.\w+:[^\r\n]*/.exec(combined)
    const errMatch = /(?:Error|TimeoutError):[^\r\n]*/.exec(combined)
    const reason =
      res.status === 0
        ? 'passed'
        : gapMatch?.[0] ||
          assertMatch?.[0] ||
          pwMatch?.[0] ||
          errMatch?.[0] ||
          `exit code ${res.status}`

    results.push({ name, passed: res.status === 0, okCount, durationSec, reason })
  }

  console.log('\n=== Tauri E2E Summary ===')
  for (const r of results) {
    const tag = r.passed ? 'PASS' : 'FAIL'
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
