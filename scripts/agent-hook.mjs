#!/usr/bin/env node
// Claude Code hook helper, wired in .claude/settings.json. Plain Node, so it runs the same from
// Git Bash, PowerShell, Linux and macOS shells.
//
//   node scripts/agent-hook.mjs pre    PreToolUse  (Edit|MultiEdit|Write|NotebookEdit)
//   node scripts/agent-hook.mjs post   PostToolUse (Edit|MultiEdit|Write|NotebookEdit)
//
// It reads the hook JSON from stdin (`tool_name`, `tool_input.file_path`, `cwd`).
// - pre: refuses a hand edit to a generated file (exit 2, the reason on stderr names the
//   generator to run instead).
// - post: runs only fast, file-scoped checks (check-features, check-code-map; no build, no
//   typecheck, no e2e). A failed check exits 2 with the problems on stderr so the agent sees
//   them; otherwise a short reminder may go back as `additionalContext` JSON on stdout.
// A hook input it cannot read exits 1 (non-blocking: the edit goes on, the user sees why).
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const here = fileURLToPath(import.meta.url)
export const REPO_ROOT = path.resolve(path.dirname(here), '..')

/** Files that a generator writes. Paths are repo-relative with `/`. */
export const GENERATED = [
  {
    pattern: /^docs\/migration\/test-matrix\.md$/i,
    generator:
      'node scripts/generate-test-matrix.mjs (inputs: e2e/*.mjs, e2e/driver/run-tauri.mjs, package.json, FEATURES.md, docs/features/*.md; the generator file is latin-1)'
  },
  {
    pattern: /^site\/landing\/bridgecast-landing\.html$/i,
    generator:
      'python3 -I site/landing/build-standalone.py (edit site/landing/index.html, live.css or app.js instead)'
  },
  {
    pattern: /^docs\/ui\/reference\/ds2\/canvas\/project\/[^/]+\.dc\.html$/i,
    generator:
      'the ds2 generators: python docs/ui/reference/ds2/gen_main.py, gen_home.py or gen_components.py (shared helpers in lib.py). ds2 is a read-only copy of the ui-v2 target'
  },
  {
    pattern: /^docs\/ui\/reference\/ds2\/tokens\.css$/i,
    generator:
      'python docs/ui/reference/ds2/build_tokens.py (reads the Untitled UI source). ds2 is a read-only copy of the ui-v2 target'
  },
  {
    pattern: /^(?:site\/release\/|tauri\/)?package-lock\.json$/i,
    generator: 'npm install (or npm ci) in that folder'
  },
  {
    pattern: /(?:^|\/)Cargo\.lock$/i,
    generator: 'cargo build / cargo update inside tauri/'
  }
]

const FEATURE_INPUTS = [
  /^FEATURES\.md$/,
  /^docs\/features\/[^/]+\.md$/,
  /^docs\/test-checklist\.md$/,
  /^e2e\/[^/]+\.mjs$/,
  /^docs\/superpowers\/plans\/README\.md$/
]
const IPC_FILES = [
  /^src\/shared\/ipc\.ts$/,
  /^src\/preload\//,
  /^docs\/ipc\.md$/,
  /^tauri\/src\/tauri-api\.ts$/,
  /^tauri\/src\/ipc-tauri\.ts$/,
  /^tauri\/src-tauri\/src\/lib\.rs$/
]
const BRIDGE_FILES = [
  /^native\//,
  /^src\/main\/slideshow\/(?:bridge-protocol|powerpoint-engine|libreoffice-engine|audio-pipe)\.ts$/,
  /^src\/main\/web\/(?:web-engine|webview2-backend|linux-browser)\.ts$/,
  /^src\/main\/key-hook\.ts$/,
  /^tauri\/src-tauri\/src\/(?:ppt\.rs|web\/bridge\.rs|web\/engine\.rs|clicker\/hook\.rs|slideshow\/powerpoint\.rs|slideshow\/sound\.rs)$/
]
const UPDATER_FILES = [
  /^src\/main\/updater\//,
  /^src\/shared\/update\.ts$/,
  /^tauri\/src-tauri\/src\/updater\.rs$/,
  /^tauri\/src-tauri\/tauri\.conf\.json$/
]

/**
 * Repo-relative `/` path of the edited file, or null when it is outside the repo or missing.
 * Backslashes are treated as separators on every OS.
 */
export function toRepoPath(file, root = REPO_ROOT, cwd = root) {
  if (typeof file !== 'string' || !file.trim()) return null
  const abs = path.resolve(cwd || root, file.replace(/\\/g, '/'))
  const rel = path.relative(root, abs)
  if (!rel || rel.startsWith('..') || path.isAbsolute(rel)) return null
  return rel.split(path.sep).join('/')
}

/** The GENERATED entry for a repo-relative path, or null. */
export function generatedRule(rel) {
  return rel ? (GENERATED.find((g) => g.pattern.test(rel)) ?? null) : null
}

function editedFile(input) {
  const t = input?.tool_input ?? {}
  return t.file_path ?? t.notebook_path ?? t.path ?? null
}

/** PreToolUse: `{ block: true, message }` for a generated file, else `{ block: false }`. */
export function preToolUse(input, root = REPO_ROOT) {
  const rel = toRepoPath(editedFile(input), root, input?.cwd)
  const rule = generatedRule(rel)
  if (!rule) return { block: false }
  return {
    block: true,
    message:
      `Blocked: ${rel} is generated; do not edit it by hand. Change its inputs, then run: ${rule.generator}. ` +
      'Rule: AGENTS.md "Non-negotiable" (hook: scripts/agent-hook.mjs).'
  }
}

async function defaultCheckFeatures(root) {
  const { checkFeatures } = await import('./check-features.mjs')
  return checkFeatures(root).map((p) => `${p.id ?? 'FEATURES.md'}: ${p.message}`)
}

async function defaultCheckCodeMap(root) {
  const { checkCodeMap } = await import('./check-code-map.mjs')
  return checkCodeMap(root).map((p) => `docs/code-map.md:${p.line}: ${p.message}`)
}

/**
 * PostToolUse: fast checks for the edited file.
 * @returns {Promise<{ problems: string[], notes: string[] }>}
 */
export async function postToolUse(input, root = REPO_ROOT, checks = {}) {
  const runFeatures = checks.checkFeatures ?? defaultCheckFeatures
  const runCodeMap = checks.checkCodeMap ?? defaultCheckCodeMap
  const rel = toRepoPath(editedFile(input), root, input?.cwd)
  const problems = []
  const notes = []
  if (!rel) return { problems, notes }
  const is = (list) => list.some((re) => re.test(rel))

  if (is(FEATURE_INPUTS)) {
    const found = await runFeatures(root)
    if (found.length) {
      problems.push(`npm run check:features failed after editing ${rel}:`, ...found)
    }
    if (/^(?:FEATURES\.md|docs\/features\/)/.test(rel)) {
      notes.push(
        'Feature inventory changed: if acceptance criteria or e2e checks changed, regenerate docs/migration/test-matrix.md with node scripts/generate-test-matrix.mjs (never edit it by hand). Behavior changes need owner approval first (bridgecast-workflow skill).'
      )
    }
  }
  if (rel === 'docs/code-map.md') {
    const found = await runCodeMap(root)
    if (found.length) problems.push(`npm run check:code-map failed:`, ...found)
  }
  if (rel === 'e2e/allowed-console-errors.json') {
    notes.push(
      'Console allowlist edited: every entry needs a narrow pattern, the suites it applies to and a reason naming the deliberate failure. Never allow a real error to make a suite pass (bridgecast-qa skill).'
    )
  }
  if (is(IPC_FILES)) {
    notes.push(
      'IPC contract touched: keep src/shared/ipc.ts, src/main/index.ts, src/preload/index.ts, tauri/src/tauri-api.ts and docs/ipc.md in step (bridgecast-migration skill, IPC parity checklist).'
    )
  }
  if (is(BRIDGE_FILES)) {
    notes.push(
      "Native helper contract touched: update every side of the JSON-lines protocol (TypeScript, Rust, C#, Swift, Python) and run that helper's self-test (bridgecast-native-bridges skill)."
    )
  }
  if (is(UPDATER_FILES)) {
    notes.push(
      "Updater touched: Electron (latest.yml, vX.Y.Z) and Tauri (latest-tauri.json, tauri-v* prereleases) must never pick up each other's releases (docs/migration/TAURI-UPDATER.md, bridgecast-migration skill)."
    )
  }
  return { problems, notes }
}

function readStdin() {
  return new Promise((resolve, reject) => {
    let data = ''
    process.stdin.setEncoding('utf8')
    process.stdin.on('data', (c) => (data += c))
    process.stdin.on('end', () => resolve(data))
    process.stdin.on('error', reject)
  })
}

async function main() {
  const mode = process.argv[2]
  if (mode !== 'pre' && mode !== 'post') {
    console.error('usage: node scripts/agent-hook.mjs pre|post  (hook JSON on stdin)')
    process.exit(1)
  }
  let input
  try {
    input = JSON.parse((await readStdin()) || '{}')
  } catch (e) {
    console.error(`agent-hook: cannot read the hook input (${e.message}); nothing checked.`)
    process.exit(1)
  }
  if (mode === 'pre') {
    const r = preToolUse(input)
    if (r.block) {
      console.error(r.message)
      process.exit(2)
    }
    return
  }
  const { problems, notes } = await postToolUse(input)
  if (problems.length) {
    console.error([...problems, ...notes].join('\n'))
    process.exit(2)
  }
  if (notes.length) {
    process.stdout.write(
      JSON.stringify({
        hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: notes.join('\n') }
      })
    )
  }
}

if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === pathToFileURL(here).href
) {
  main().catch((e) => {
    console.error(`agent-hook: ${e?.stack ?? e}`)
    process.exit(1)
  })
}

// Exposed for the settings test: the file the hooks run must exist.
export const HOOK_SCRIPT = here
export const hookScriptExists = () => fs.existsSync(here)
