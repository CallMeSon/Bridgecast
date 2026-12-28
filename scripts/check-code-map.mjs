// Checks that every file path referenced in docs/code-map.md exists in the repo.
//
// What counts as a reference:
// - a backtick token with a `/` (`src/main/state.ts`, `omt/output.ts`, `test/integration`),
//   anywhere in the file;
// - a backtick bare file name with a code/doc extension (`state.ts`) in the first table cell that
//   holds code, or in prose, but only inside a section that names its folder;
// - a relative markdown link target (`[ipc.md](ipc.md)`).
// Tokens with spaces, `<...>`, `:` or `...` are not paths and are skipped.
//
// How a reference resolves: from the repo root, or from a section folder. A section folder is a
// backtick folder in a heading (`## \`src/main/\``, `### \`src/main/omt/\``), or the folder named
// by a line "file names in this section are in `src/renderer/src/`". Folders of enclosing
// headings apply too. `*` matches inside the last path segment. Matching is case-sensitive on
// every OS. A folder named in the root .gitignore (`out/`, `dist/`) is accepted: it is generated.
//
// Run: npm run check:code-map (or node scripts/check-code-map.mjs [--root <dir>]).
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const BARE_FILE_RE =
  /^[\w.@+*-]+\.(?:ts|tsx|mts|cts|js|mjs|cjs|json|jsonl|md|css|html|ps1|sh|py|swift|cs|csproj|rs|toml|ya?ml)$/i
const SLASH_PATH_RE = /^[\w.@+*\-/]+$/
const SECTION_DIR_RE = /names in this section are in `([^`]+\/)`/i

/** Backtick tokens of one line, in order. */
function backticks(line) {
  return [...line.matchAll(/`([^`]+)`/g)].map((m) => m[1])
}

/** Splits a table row into cells, ignoring `|` inside backticks. */
function tableCells(line) {
  const cells = []
  let cur = ''
  let inTick = false
  for (const ch of line.trim().replace(/^\|/, '').replace(/\|$/, '')) {
    if (ch === '`') inTick = !inTick
    if (ch === '|' && !inTick) {
      cells.push(cur)
      cur = ''
    } else cur += ch
  }
  cells.push(cur)
  return cells
}

/** 'slash' | 'bare' | null for a backtick token. */
export function classifyToken(token) {
  if (/[\s<>:=()|,]/.test(token) || token.includes('...') || token.includes('//')) return null
  if (token.includes('/')) return SLASH_PATH_RE.test(token) && /\w/.test(token) ? 'slash' : null
  return BARE_FILE_RE.test(token) ? 'bare' : null
}

/**
 * Lists every path reference of a code-map markdown text.
 * @returns {{ line: number, ref: string, kind: 'slash' | 'bare' | 'link', bases: string[] }[]}
 */
export function extractRefs(markdown) {
  const refs = []
  /** @type {{ level: number, bases: string[] }[]} */
  const stack = []
  let inFence = false
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  lines.forEach((text, i) => {
    const line = i + 1
    if (/^\s*```/.test(text)) {
      inFence = !inFence
      return
    }
    if (inFence) return
    const heading = /^(#{1,6})\s+(.*)$/.exec(text)
    if (heading) {
      const level = heading[1].length
      while (stack.length && stack[stack.length - 1].level >= level) stack.pop()
      const bases = backticks(heading[2]).filter((t) => t.endsWith('/') && classifyToken(t))
      stack.push({ level, bases })
      for (const t of bases) refs.push({ line, ref: t, kind: 'slash', bases: [] })
      return
    }
    const sectionDir = SECTION_DIR_RE.exec(text)
    if (sectionDir && stack.length) stack[stack.length - 1].bases.push(sectionDir[1])
    const bases = stack.flatMap((s) => s.bases)

    for (const m of text.matchAll(/\]\(([^)\s]+)\)/g)) {
      const target = m[1].split('#')[0]
      if (target && !/^[a-z][a-z0-9+.-]*:/i.test(target)) {
        refs.push({ line, ref: target, kind: 'link', bases: [] })
      }
    }

    const isTable = text.trimStart().startsWith('|')
    if (isTable && /^\s*\|[\s:|-]+\|?\s*$/.test(text)) return
    const cells = isTable ? tableCells(text) : [text]
    const firstCodeCell = cells.findIndex((c) => c.includes('`'))
    cells.forEach((cell, ci) => {
      for (const token of backticks(cell)) {
        const kind = classifyToken(token)
        if (kind === 'slash') refs.push({ line, ref: token, kind, bases })
        else if (kind === 'bare' && bases.length && (!isTable || ci === firstCodeCell)) {
          refs.push({ line, ref: token, kind, bases })
        }
      }
    })
  })
  return refs
}

/** Entries of a folder, or [] when it is not a folder. */
function entries(dir) {
  try {
    return fs.readdirSync(dir)
  } catch {
    return []
  }
}

/**
 * True when `rel` (may hold `*` in its last segment) exists under `dir`, inside `rootDir`.
 * Case-sensitive on every OS, so Windows and Linux CI agree.
 */
function existsUnder(rootDir, dir, rel) {
  const target = path.resolve(dir, rel)
  const inside = path.relative(rootDir, target)
  if (inside.startsWith('..') || path.isAbsolute(inside)) return false
  if (inside === '') return true
  let cur = rootDir
  const parts = inside.split(path.sep)
  for (let i = 0; i < parts.length; i++) {
    const part = parts[i]
    const names = entries(cur)
    if (i === parts.length - 1 && part.includes('*')) {
      const re = new RegExp(`^${part.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`)
      return names.some((n) => re.test(n))
    }
    if (!names.includes(part)) return false
    cur = path.join(cur, part)
  }
  return true
}

/** Plain folder or file names listed in the root .gitignore (`out/`, `dist`), without slashes. */
function gitignoredNames(rootDir) {
  let text = ''
  try {
    text = fs.readFileSync(path.join(rootDir, '.gitignore'), 'utf8')
  } catch {
    return new Set()
  }
  return new Set(
    text
      .split(/\r?\n/)
      .map((l) => l.trim().replace(/\/$/, ''))
      .filter((l) => l && !/[#!*/\\]/.test(l))
  )
}

/**
 * Checks docs/code-map.md (or `docFile`) against the repo at `rootDir`.
 * @returns {{ line: number, ref: string, message: string }[]}
 */
export function checkCodeMap(rootDir, docFile = 'docs/code-map.md') {
  const docPath = path.join(rootDir, docFile)
  if (!fs.existsSync(docPath)) return [{ line: 0, ref: docFile, message: 'file not found' }]
  const problems = []
  const ignored = gitignoredNames(rootDir)
  for (const r of extractRefs(fs.readFileSync(docPath, 'utf8'))) {
    let ok
    if (r.kind === 'link') ok = existsUnder(rootDir, path.dirname(docPath), r.ref)
    else if (r.kind === 'slash' && ignored.has(r.ref.replace(/\/$/, ''))) {
      // Generated, gitignored build output (`out/`, `dist/`): documented but never committed.
      ok = true
    } else {
      const dirs = r.kind === 'slash' ? ['', ...r.bases] : r.bases
      ok = dirs.some((base) => existsUnder(rootDir, path.join(rootDir, base), r.ref))
    }
    if (!ok) {
      const where = r.kind === 'link' ? docFile : ['(repo root)', ...r.bases].join(', ')
      const tried = r.kind === 'bare' ? r.bases.join(', ') : where
      problems.push({
        line: r.line,
        ref: r.ref,
        message: `\`${r.ref}\` not found (tried ${tried})`
      })
    }
  }
  return problems
}

const here = fileURLToPath(import.meta.url)
if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === pathToFileURL(here).href
) {
  const rootIdx = process.argv.indexOf('--root')
  const root =
    rootIdx >= 0 && process.argv[rootIdx + 1]
      ? path.resolve(process.argv[rootIdx + 1])
      : path.resolve(path.dirname(here), '..')
  const problems = checkCodeMap(root)
  if (problems.length === 0) {
    const count = extractRefs(fs.readFileSync(path.join(root, 'docs/code-map.md'), 'utf8')).length
    console.log(`code-map: ${count} paths ok`)
  } else {
    for (const p of problems) console.log(`docs/code-map.md:${p.line}: ${p.message}`)
    process.exit(1)
  }
}
