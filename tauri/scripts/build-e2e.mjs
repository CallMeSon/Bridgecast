#!/usr/bin/env node
/**
 * Builds the Tauri frontend bundle (`tauri/dist`) and the `e2e`-featured Rust binary
 * into the shared Cargo target folder (`C:\Users\PC\.cache\bridgecast-target` by default).
 *
 * Usage:
 *   node tauri/scripts/build-e2e.mjs           # build frontend + Rust binary
 *   node tauri/scripts/build-e2e.mjs --rust    # rebuild Rust binary only (skip Vite)
 */
import { execFileSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const __dirname = path.dirname(fileURLToPath(import.meta.url))
const tauriRoot = path.resolve(__dirname, '..')
const srcTauri = path.join(tauriRoot, 'src-tauri')
const defaultTargetDir = 'C:\\Users\\PC\\.cache\\bridgecast-target'
const targetDir = process.env.CARGO_TARGET_DIR || defaultTargetDir
const rustOnly = process.argv.includes('--rust')

if (process.platform !== 'win32') {
  console.error('Tauri e2e build is Windows-only during phase 1.')
  process.exit(1)
}

if (!fs.existsSync(path.join(tauriRoot, 'node_modules'))) {
  console.log('Installing tauri/ dependencies (npm ci)...')
  execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['ci'], {
    cwd: tauriRoot,
    stdio: 'inherit',
    shell: true
  })
}

if (!rustOnly) {
  console.log('Building Tauri frontend bundle (tauri/dist)...')
  execFileSync(process.platform === 'win32' ? 'npm.cmd' : 'npm', ['run', 'build'], {
    cwd: tauriRoot,
    stdio: 'inherit',
    shell: true
  })
}

console.log(`Building bridgecast-tauri (--features e2e) into ${targetDir}...`)
execFileSync('cargo', ['build', '--features', 'e2e'], {
  cwd: srcTauri,
  stdio: 'inherit',
  env: { ...process.env, CARGO_TARGET_DIR: targetDir }
})

const bin = path.join(targetDir, 'debug', 'bridgecast-tauri.exe')
if (!fs.existsSync(bin)) {
  console.error(`Expected Tauri e2e binary not found: ${bin}`)
  process.exit(1)
}
console.log(`Ready: ${bin}`)
