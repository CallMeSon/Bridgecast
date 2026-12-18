#!/usr/bin/env node
/**
 * Cleans stale Rust build output in the shared Cargo target directory.
 *
 * Uses `cargo sweep --time <days>` when cargo-sweep (MIT) is installed;
 * otherwise runs `cargo clean` on the prototype Cargo manifests (or removes
 * the shared target directory with `--all`).
 *
 * Usage:
 *   npm run clean:rust              # sweep artifacts older than 7 days, or cargo clean
 *   npm run clean:rust -- --days 3  # sweep artifacts older than 3 days
 *   npm run clean:rust -- --all     # full cargo clean of the shared target folder
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const protoRoot = path.resolve(__dirname, '..')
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

const manifests = [
  path.join(protoRoot, 'src-tauri', 'Cargo.toml'),
  path.join(protoRoot, 'crates', 'program-rs', 'Cargo.toml')
].filter((p) => fs.existsSync(p))

const env = { ...process.env, CARGO_TARGET_DIR: targetDir }

if (dryRun) {
  console.log(
    `[dry-run] Would run ${!cleanAll && hasCargoSweep() ? `cargo sweep --time ${days}` : 'cargo clean'} on ${manifests.length} manifest(s).`
  )
  process.exit(0)
}

if (!cleanAll && hasCargoSweep()) {
  console.log(`Running cargo sweep --time ${days} on prototype manifests...`)
  for (const manifest of manifests) {
    execFileSync('cargo', ['sweep', '--time', String(days), '--manifest-path', manifest], {
      stdio: 'inherit',
      env
    })
  }
} else {
  console.log(
    cleanAll
      ? 'Running full cargo clean (--all)...'
      : 'cargo-sweep not installed (optional: cargo install cargo-sweep); running cargo clean...'
  )
  for (const manifest of manifests) {
    execFileSync('cargo', ['clean', '--manifest-path', manifest], {
      stdio: 'inherit',
      env
    })
  }
}

const after = dirSizeBytes(targetDir)
console.log(
  `Done. Target directory: ${fmtMb(before)} -> ${fmtMb(after)} (freed ${fmtMb(Math.max(0, before - after))})`
)
