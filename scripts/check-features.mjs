// Checks FEATURES.md against the repo: every entry is complete, every path it names exists,
// every e2e reference matches a literal check(...) message, every manual heading exists.
// Run: npm run check:features. Spec: docs/superpowers/specs/2026-12-08-dev-workflow-design.md 5.1-5.2.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const STATUSES = ['active', 'windows-only', 'removed']
const FIELDS = [
  'Status',
  'Area',
  'Behavior',
  'Code',
  'Tests',
  'Manual',
  'Spec',
  'Changed',
  'Removed'
]
const LIST_FIELDS = new Set(['Behavior', 'Code', 'Tests', 'Manual', 'Spec', 'Changed'])
const REMOVED_RE = /^\d{4}-\d{2}-\d{2}, approved by owner \(.+\)$/
const SEP = ' › '

/** Split on commas that are not inside "double quotes". */
function splitList(value) {
  const parts = []
  let cur = ''
  let quoted = false
  for (const ch of value) {
    if (ch === '"') quoted = !quoted
    if (ch === ',' && !quoted) {
      parts.push(cur)
      cur = ''
    } else cur += ch
  }
  parts.push(cur)
  return parts.map((s) => s.trim()).filter(Boolean)
}

/** @returns {{ features: object[], problems: {id: string|null, message: string}[] }} */
export function parseFeatures(markdown) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const features = []
  const problems = []
  const seen = new Set()
  let cur = null
  let field = null // name of the field whose sub-bullets are being read
  let seenFields = null

  const finish = () => {
    if (!cur) return
    const { id } = cur
    const miss = (name) => problems.push({ id, message: `missing field ${name}` })
    for (const name of ['Status', 'Area']) if (!seenFields.has(name)) miss(name)
    if (!seenFields.has('Behavior') || cur.behavior.length === 0) miss('Behavior')
    if (cur.status !== 'removed' && cur.code.length === 0) miss('Code')
    if (cur.status === 'active' && cur.tests.length === 0) {
      problems.push({ id, message: 'active feature has no Tests' })
    }
    if (cur.status === 'windows-only' && cur.manual.length === 0) {
      problems.push({ id, message: 'windows-only feature has no Manual heading' })
    }
    if (cur.status === 'removed') {
      if (!cur.removed) {
        problems.push({ id, message: 'removed feature has no Removed approval line' })
      } else if (!REMOVED_RE.test(cur.removed)) {
        problems.push({
          id,
          message: 'Removed must read "<yyyy-mm-dd>, approved by owner (<reason or link>)"'
        })
      }
    }
    features.push(cur)
    cur = null
  }

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '')
    const head = /^### (F-\d{3,})\s+(.+)$/.exec(line)
    if (head) {
      finish()
      const id = head[1]
      if (seen.has(id)) problems.push({ id, message: `duplicate id ${id}` })
      seen.add(id)
      cur = {
        id,
        title: head[2].trim(),
        status: '',
        area: '',
        behavior: [],
        code: [],
        tests: [],
        manual: [],
        spec: [],
        changed: [],
        removed: null
      }
      seenFields = new Set()
      field = null
      continue
    }
    if (/^#{1,3} /.test(line)) {
      finish()
      field = null
      continue
    }
    if (!cur) continue
    const top = /^- ([A-Za-z]+):\s*(.*)$/.exec(line)
    if (top) {
      const name = top[1]
      const value = top[2].trim()
      field = null
      if (!FIELDS.includes(name)) {
        problems.push({ id: cur.id, message: `unknown field ${name}` })
        continue
      }
      seenFields.add(name)
      if (name === 'Status') {
        cur.status = value
        if (!STATUSES.includes(value)) {
          problems.push({ id: cur.id, message: `Status must be one of ${STATUSES.join(', ')}` })
        }
      } else if (name === 'Area') cur.area = value
      else if (name === 'Removed') cur.removed = value || null
      else if (LIST_FIELDS.has(name)) {
        const key = name.toLowerCase()
        if (value) {
          // Behavior and Changed are prose: a comma is not a separator.
          if (name === 'Behavior' || name === 'Changed') cur[key].push(value)
          else cur[key].push(...splitList(value))
        } else field = key
      }
      continue
    }
    const sub = /^\s+- (.*)$/.exec(line)
    if (sub && field) cur[field].push(sub[1].trim())
  }
  finish()
  return { features, problems }
}

/** Decoded string literals found inside every check(...) call of a JS source. */
export function checkLiterals(src) {
  const out = []
  const re = /(?<![\w.$])check\s*\(/g
  let m
  while ((m = re.exec(src))) scanCall(src, m.index + m[0].length, out)
  return out
}

const ESCAPES = { n: '\n', t: '\t', r: '\r' }

/** Reads a quoted string starting after its opening quote; returns [value, indexAfterClose]. */
function readQuoted(src, i, quote) {
  let val = ''
  while (i < src.length && src[i] !== quote) {
    if (src[i] === '\\') {
      i++
      val += ESCAPES[src[i]] ?? src[i]
    } else val += src[i]
    i++
  }
  return [val, i + 1]
}

/** Reads a template literal after its backtick; pushes its literal chunks, skips ${...}. */
function readTemplate(src, i, out) {
  let chunk = ''
  while (i < src.length && src[i] !== '`') {
    if (src[i] === '\\') {
      i++
      chunk += ESCAPES[src[i]] ?? src[i]
    } else if (src[i] === '$' && src[i + 1] === '{') {
      if (chunk) out.push(chunk)
      chunk = ''
      i = skipExpr(src, i + 2)
      continue
    } else chunk += src[i]
    i++
  }
  if (chunk) out.push(chunk)
  return i + 1
}

/** Skips a ${...} expression body; returns the index after its closing brace. */
function skipExpr(src, i) {
  let depth = 1
  while (i < src.length && depth > 0) {
    const ch = src[i]
    if (ch === "'" || ch === '"') i = readQuoted(src, i + 1, ch)[1]
    else if (ch === '`') i = readTemplate(src, i + 1, [])
    else {
      if (ch === '{') depth++
      else if (ch === '}') depth--
      i++
    }
  }
  return i
}

/** Walks one call's arguments from just after "(", collecting string literals. */
function scanCall(src, i, out) {
  let depth = 1
  while (i < src.length && depth > 0) {
    const ch = src[i]
    if (ch === "'" || ch === '"') {
      const [val, next] = readQuoted(src, i + 1, ch)
      out.push(val)
      i = next
    } else if (ch === '`') i = readTemplate(src, i + 1, out)
    else if (ch === '/' && src[i + 1] === '/') {
      while (i < src.length && src[i] !== '\n') i++
    } else if (ch === '/' && src[i + 1] === '*') {
      const end = src.indexOf('*/', i + 2)
      i = end < 0 ? src.length : end + 2
    } else {
      if (ch === '(') depth++
      else if (ch === ')') depth--
      i++
    }
  }
}

/** "path" or `path › "text"` -> { file, text|null }. */
function splitRef(ref) {
  const at = ref.indexOf(SEP)
  if (at < 0) return { file: ref.trim(), text: null }
  const file = ref.slice(0, at).trim()
  const rest = ref.slice(at + SEP.length).trim()
  if (rest.length >= 2 && rest.startsWith('"') && rest.endsWith('"')) {
    return { file, text: rest.slice(1, -1) }
  }
  return { file, text: undefined } // malformed: text is not in double quotes
}

const isGlob = (p) => /[*?[]/.test(p)

export function checkFeatures(rootDir) {
  const file = path.join(rootDir, 'FEATURES.md')
  if (!fs.existsSync(file)) return [{ id: null, message: 'FEATURES.md not found' }]
  const { features, problems } = parseFeatures(fs.readFileSync(file, 'utf8'))
  const read = (rel) => fs.readFileSync(path.join(rootDir, rel), 'utf8')
  const exists = (rel) => {
    const abs = path.resolve(rootDir, rel)
    return !path.relative(rootDir, abs).startsWith('..') && fs.existsSync(abs)
  }
  const cache = new Map()
  const literalsOf = (rel) => {
    if (!cache.has(rel)) cache.set(rel, checkLiterals(read(rel)))
    return cache.get(rel)
  }

  for (const f of features) {
    const add = (message) => problems.push({ id: f.id, message })
    if (f.status !== 'removed') {
      for (const [name, refs] of [
        ['Code', f.code],
        ['Spec', f.spec]
      ]) {
        for (const p of refs) {
          if (isGlob(p)) add(`${name} path ${p} is a glob; list files or a folder`)
          else if (!exists(p)) add(`${name} path ${p} does not exist`)
        }
      }
      for (const ref of f.tests) {
        const { file: p, text } = splitRef(ref)
        if (isGlob(p)) add(`Tests path ${p} is a glob; list files`)
        else if (!exists(p)) add(`Tests path ${p} does not exist`)
        else if (text === undefined) add(`Tests reference ${ref} must read path › "text"`)
        else if (text !== null) {
          const hit = p.startsWith('e2e/')
            ? literalsOf(p).some((l) => l.includes(text))
            : read(p).includes(text)
          if (!hit) add(`Tests reference ${p} has no check(...) message containing "${text}"`)
        }
      }
      for (const ref of f.manual) {
        const { file: p, text } = splitRef(ref)
        if (!exists(p)) add(`Manual path ${p} does not exist`)
        else if (text === undefined) add(`Manual reference ${ref} must read path › "heading"`)
        else if (text !== null) {
          const headings = read(p)
            .replace(/\r\n?/g, '\n')
            .split('\n')
            .filter((l) => l.startsWith('## '))
            .map((l) => l.slice(3).trim())
          if (!headings.includes(text)) add(`Manual heading "${text}" is not a ## heading in ${p}`)
        }
      }
    }
  }
  return problems
}

const here = fileURLToPath(import.meta.url)
if (
  process.argv[1] &&
  pathToFileURL(path.resolve(process.argv[1])).href === pathToFileURL(here).href
) {
  const root = path.resolve(path.dirname(here), '..')
  const problems = checkFeatures(root)
  if (problems.length === 0) {
    const n = parseFeatures(fs.readFileSync(path.join(root, 'FEATURES.md'), 'utf8')).features.length
    console.log(`features: ${n} ok`)
  } else {
    for (const p of problems) console.log(`${p.id ?? 'FEATURES.md'}: ${p.message}`)
    process.exit(1)
  }
}
