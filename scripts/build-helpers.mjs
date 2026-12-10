// Rebuilds the Windows helpers whose source is newer than their exe (or that were never
// built), so `npm run dev` and the e2e runners never use a stale one. No-op off Windows.
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const HELPERS = ['web-bridge', 'ppt-bridge', 'key-bridge']

/** True when `exe` is missing or older than a source file directly in `dir`. */
export function isStale(dir, exe) {
  if (!fs.existsSync(exe)) return true
  const built = fs.statSync(exe).mtimeMs
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .some((f) => f.isFile() && fs.statSync(path.join(dir, f.name)).mtimeMs > built)
}

function main() {
  if (process.platform !== 'win32') return
  for (const name of HELPERS) {
    const dir = path.join(root, 'native', name)
    const exe = path.join(dir, 'bin', 'Release', 'net48', `${name}.exe`)
    if (!isStale(dir, exe)) continue
    if (spawnSync('dotnet', ['--version']).error) {
      console.warn(`[helpers] ${name} is stale: install the .NET SDK to rebuild it.`)
      continue
    }
    console.log(`[helpers] building ${name}`)
    const script = path.join(root, 'scripts', `build-${name}.ps1`)
    const r = spawnSync(
      'powershell',
      ['-NoProfile', '-ExecutionPolicy', 'Bypass', '-File', script],
      { stdio: 'inherit' }
    )
    if (r.status !== 0) {
      console.error(`[helpers] ${name} did not build (is Bridgecast still running?).`)
      process.exit(1)
    }
    // MSBuild leaves an up-to-date exe alone: stamp it so the next start does not rebuild.
    const now = new Date()
    fs.utimesSync(exe, now, now)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) main()
