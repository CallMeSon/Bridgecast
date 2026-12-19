#!/usr/bin/env node
/**
 * Cleans stale Rust build output in the shared Cargo target directory.
 *
 * Uses `cargo sweep --time <days>` when cargo-sweep (MIT) is installed; otherwise removes only
 * this repo's own crates (`cargo clean -p`), keeping the compiled dependencies other worktrees
 * share. `--all` runs a full `cargo clean` of the shared target folder.
 *
 * Usage:
 *   npm run clean:rust              # sweep artifacts older than 7 days, or clean own crates
 *   npm run clean:rust -- --days 3  # sweep artifacts older than 3 days
 *   npm run clean:rust -- --all     # full cargo clean of the shared target folder
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const tauriRoot = path.resolve(__dirname, '..')
const defaultTargetDir = 'C:\\Users\\PC\\.cache\\bridgecast-target'
const targetDir = process.env.CARGO_TARGET_DIR || defaultTargetDir

const args = process.argv.slice(2)
const cleanAll = args.includes('--all')
const dryRun = args.includes('--dry-run')
const daysIdx = args.indexOf('--days')
const days = daysIdx >= 0 && args[daysIdx + 1] ? Number(args[daysIdx + 1]) : 7

function dirSizeBytes(dir) {
  if (!fs.existsSync(dir)) return 0
  let total = 0
  const stack = [dir]
  while (stack.length > 0) {
    const cur = stack.pop()
    let entries
    try {
      entries = fs.readdirSync(cur, { withFileTypes: true })
    } catch {
      continue
    }
    for (const e of entries) {
      const full = path.join(cur, e.name)
      try {
        if (e.isDirectory()) stack.push(full)
        else total += fs.statSync(full).size
      } catch {
        // ignore transient files
      }
    }
  }
  return total
}

function fmtMb(bytes) {
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function hasCargoSweep() {
  try {
    execFileSync('cargo', ['sweep', '--version'], { stdio: 'ignore' })
    return true
  } catch {
    return false
  }
}

const before = dirSizeBytes(targetDir)
console.log(`Target directory: ${targetDir} (${fmtMb(before)})`)

// Each manifest with the packages it owns (they are separate Cargo workspaces).
const crates = [
  { manifest: path.join(tauriRoot, 'src-tauri', 'Cargo.toml'), pkg: 'bridgecast-tauri' },
  { manifest: path.join(tauriRoot, 'crates', 'program-rs', 'Cargo.toml'), pkg: 'program-rs' },
  { manifest: path.join(tauriRoot, 'crates', 'canvas-rs', 'Cargo.toml'), pkg: 'canvas-rs' },
  { manifest: path.join(tauriRoot, 'crates', 'sections-rs', 'Cargo.toml'), pkg: 'sections-rs' },
  { manifest: path.join(tauriRoot, 'crates', 'settings-rs', 'Cargo.toml'), pkg: 'settings-rs' },
  { manifest: path.join(tauriRoot, 'crates', 'displays-rs', 'Cargo.toml'), pkg: 'displays-rs' },
  { manifest: path.join(tauriRoot, 'crates', 'hdmi-plan-rs', 'Cargo.toml'), pkg: 'hdmi-plan-rs' }
].filter((c) => fs.existsSync(c.manifest))

const env = { ...process.env, CARGO_TARGET_DIR: targetDir }
const sweep = !cleanAll && hasCargoSweep()

function run(cmdArgs) {
  if (dryRun) {
    console.log(`[dry-run] cargo ${cmdArgs.join(' ')}`)
    return
  }
  execFileSync('cargo', cmdArgs, { stdio: 'inherit', env })
}

if (cleanAll) {
  console.log('Running full cargo clean of the shared target folder (--all)...')
  // One clean removes the whole shared target folder.
  if (crates[0]) run(['clean', '--manifest-path', crates[0].manifest])
} else if (sweep) {
  console.log(`Running cargo sweep --time ${days}...`)
  for (const c of crates) run(['sweep', '--time', String(days), path.dirname(c.manifest)])
} else {
  console.log(
    'cargo-sweep not installed (optional: cargo install cargo-sweep); cleaning only our own crates...'
  )
  for (const c of crates) run(['clean', '--manifest-path', c.manifest, '-p', c.pkg])
}

const after = dirSizeBytes(targetDir)
console.log(
  `Done. Target directory: ${fmtMb(before)} -> ${fmtMb(after)} (freed ${fmtMb(Math.max(0, before - after))})`
)