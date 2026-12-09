// Checks FEATURES.md index and docs/features/*.md area files against the repo:
// every entry is complete, every path exists, every e2e reference matches a literal check(...)
// message, every manual heading exists, and acceptance criteria & tags are valid.
// Run: npm run check:features.
// Specs: docs/superpowers/specs/2026-12-08-dev-workflow-design.md 5.1-5.2,
//        docs/superpowers/specs/2026-12-09-acceptance-criteria-design.md 4.1-4.4.
import * as fs from 'node:fs'
import * as path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const STATUSES = ['active', 'windows-only', 'removed']
const FIELDS = [
  'Status',
  'Area',
  'Behavior',
  'Acceptance',
  'Code',
  'Tests',
  'Manual',
  'Spec',
  'Changed',
  'Removed'
]
const LIST_FIELDS = new Set([
  'Behavior',
  'Acceptance',
  'Code',
  'Tests',
  'Manual',
  'Spec',
  'Changed'
])
const REMOVED_RE = /^\d{4}-\d{2}-\d{2}, approved by owner \(.+\)$/
const AC_ID_RE = /^AC-\d{3}\.\d+$/
const OPT_IN_LINE = '<!-- acceptance: required -->'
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

/** Parses one `[...]` tag body into a Tag object, or null if not a known tag. */
function parseTag(rawTag) {
  if (rawTag === 'none') return { kind: 'none', ref: null }
  if (rawTag.startsWith('auto:')) return { kind: 'auto', ref: rawTag.slice(5).trim() }
  if (rawTag.startsWith('auto-blocked:')) {
    return { kind: 'auto-blocked', ref: rawTag.slice(13).trim() }
  }
  if (rawTag.startsWith('manual:')) return { kind: 'manual', ref: rawTag.slice(7).trim() }
  return null
}

/** Parses one Acceptance bullet string into { id, text, tags, platform, problem? }. */
function parseAcceptanceItem(raw) {
  const trimmed = raw.trim()
  const head = /^(AC-\S+)\s+([\s\S]+)$/.exec(trimmed)
  if (!head) {
    return {
      id: null,
      text: trimmed,
      tags: [],
      platform: null,
      problem: `malformed AC id in "${trimmed}"`
    }
  }
  const acId = head[1]
  let rest = head[2].trim()
  let platform = null
  const plat = /^\(([^)]+)\)\s+([\s\S]+)$/.exec(rest)
  if (plat) {
    platform = plat[1].trim()
    rest = plat[2].trim()
  }
  const tags = []
  while (true) {
    const tm = /\s*\[([^\]]+)\]\s*$/.exec(rest)
    if (!tm) break
    const parsed = parseTag(tm[1].trim())
    if (!parsed) break
    tags.unshift(parsed)
    rest = rest.slice(0, tm.index).trimEnd()
  }
  const problem = AC_ID_RE.test(acId) ? null : `malformed AC id ${acId}`
  return { id: acId, text: rest.trim(), tags, platform, problem }
}

/** @returns {{ rows: {id: string, title: string, status: string, areaFile: string}[], problems: {id: string|null, message: string}[] }} */
export function parseIndex(markdown) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const rows = []
  const problems = []
  const seen = new Set()
  for (const raw of lines) {
    const line = raw.trim()
    if (!line.startsWith('|')) continue
    const cells = line
      .slice(1, line.endsWith('|') ? -1 : undefined)
      .split('|')
      .map((c) => c.trim())
    if (cells.length < 4) continue
    if (cells[0] === 'ID' || /^-+$/.test(cells[0])) continue
    const [id, title, status, rawArea] = cells
    if (!/^F-\d{3,}$/.test(id)) {
      problems.push({ id: id || null, message: `malformed index feature id "${id}"` })
      continue
    }
    if (seen.has(id)) problems.push({ id, message: `duplicate id ${id} in index` })
    seen.add(id)
    if (!STATUSES.includes(status)) {
      problems.push({ id, message: `Status must be one of ${STATUSES.join(', ')}` })
    }
    const link = /^\[[^\]]+\]\(([^)]+)\)$/.exec(rawArea)
    const areaFile = (link ? link[1] : rawArea).trim()
    rows.push({ id, title, status, areaFile })
  }
  if (rows.length === 0) {
    problems.push({ id: null, message: 'FEATURES.md index has no entries' })
  }
  return { rows, problems }
}

/** @returns {{ features: object[], optedIn: boolean, problems: {id: string|null, message: string}[] }} */
export function parseFeatures(markdown, opts = {}) {
  const lines = markdown.replace(/\r\n?/g, '\n').split('\n')
  const firstNonEmpty = lines.find((l) => l.trim() !== '')?.trim() ?? ''
  const optedIn = opts.optedIn ?? firstNonEmpty === OPT_IN_LINE
  const features = []
  const problems = []
  const seen = new Set()
  let cur = null
  let field = null // name of the field whose sub-bullets are being read
  let seenFields = null
  let rawAcceptance = []

  const finish = () => {
    if (!cur) return
    const { id } = cur
    const miss = (name) => problems.push({ id, message: `missing field ${name}` })
    for (const name of ['Status', 'Area']) if (!seenFields.has(name)) miss(name)

    cur.acceptance = rawAcceptance.map((line) => parseAcceptanceItem(line))

    if (optedIn) {
      if (cur.behavior.length > 0) {
        problems.push({ id, message: 'opted-in area entry must not have Behavior' })
      }
      if (cur.status !== 'removed' && cur.acceptance.length === 0) {
        problems.push({ id, message: 'opted-in area entry is missing Acceptance' })
      }
    } else if (cur.behavior.length === 0 && cur.acceptance.length === 0) {
      miss('Behavior')
    }

    const fNum = id.slice(2)
    for (const ac of cur.acceptance) {
      if (ac.problem) {
        problems.push({ id, message: ac.problem })
        continue
      }
      if (ac.id) {
        const acNum = ac.id.slice(3).split('.')[0]
        if (acNum !== fNum) {
          problems.push({ id, message: `malformed AC id ${ac.id} for ${id}` })
        }
      }
      if (ac.tags.length === 0) {
        problems.push({ id, message: `AC ${ac.id ?? ''} has no tag`.trim() })
      }
    }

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
    rawAcceptance = []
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
        acceptance: [],
        code: [],
        tests: [],
        manual: [],
        spec: [],
        changed: [],
        removed: null
      }
      rawAcceptance = []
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
          if (name === 'Behavior' || name === 'Changed') cur[key].push(value)
          else if (name === 'Acceptance') rawAcceptance.push(value)
          else cur[key].push(...splitList(value))
        } else field = key
      }
      continue
    }
    const sub = /^\s+- (.*)$/.exec(line)
    if (sub && field) {
      if (field === 'acceptance') rawAcceptance.push(sub[1].trim())
      else cur[field].push(sub[1].trim())
      continue
    }
    const cont = /^\s+(\S.*)$/.exec(line)
    if (cont && field) {
      const target = field === 'acceptance' ? rawAcceptance : cur[field]
      if (target.length > 0) target[target.length - 1] += ' ' + cont[1].trim()
    }
  }
  finish()
  return { features, optedIn, problems }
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

function requiredE2eSuites(rootDir) {
  const pkgPath = path.join(rootDir, 'package.json')
  if (!fs.existsSync(pkgPath)) return new Set()
  const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf8'))
  const cmd = pkg?.scripts?.['test:e2e:all'] ?? ''
  return new Set(cmd.match(/\be2e\/[\w-]+\.mjs\b/g) ?? [])
}

function loadInventory(rootDir) {
  const indexFile = path.join(rootDir, 'FEATURES.md')
  if (!fs.existsSync(indexFile)) {
    return { rows: [], areaResults: [], problems: [{ id: null, message: 'FEATURES.md not found' }] }
  }
  const exists = (rel) => {
    const abs = path.resolve(rootDir, rel)
    return !path.relative(rootDir, abs).startsWith('..') && fs.existsSync(abs)
  }
  const { rows, problems } = parseIndex(fs.readFileSync(indexFile, 'utf8'))
  const indexById = new Map(rows.map((r) => [r.id, r]))
  const areaFiles = [...new Set(rows.map((r) => r.areaFile))]
  const areaFileSet = new Set(areaFiles)
  const featuresDir = path.join(rootDir, 'docs', 'features')
  if (fs.existsSync(featuresDir)) {
    for (const name of fs.readdirSync(featuresDir).sort()) {
      if (!name.endsWith('.md')) continue
      const rel = `docs/features/${name}`
      if (!areaFileSet.has(rel)) {
        areaFileSet.add(rel)
        areaFiles.push(rel)
      }
    }
  }
  const areaResults = []
  const seenFeatureIds = new Set()

  for (const areaFile of areaFiles) {
    if (!exists(areaFile)) {
      for (const r of rows.filter((row) => row.areaFile === areaFile)) {
        problems.push({ id: r.id, message: `area file ${areaFile} does not exist` })
      }
      continue
    }
    const parsed = parseFeatures(fs.readFileSync(path.join(rootDir, areaFile), 'utf8'))
    problems.push(...parsed.problems)
    for (const f of parsed.features) {
      if (seenFeatureIds.has(f.id)) {
        problems.push({ id: f.id, message: `duplicate id ${f.id}` })
      }
      seenFeatureIds.add(f.id)
      const row = indexById.get(f.id)
      if (!row) {
        problems.push({
          id: f.id,
          message: `entry ${f.id} in ${areaFile} is not listed in FEATURES.md index`
        })
      } else if (row.areaFile !== areaFile) {
        problems.push({
          id: f.id,
          message: `entry ${f.id} is in ${areaFile} but FEATURES.md index lists ${row.areaFile}`
        })
      }
    }
    areaResults.push({ areaFile, features: parsed.features })
  }

  for (const row of rows) {
    if (exists(row.areaFile) && !seenFeatureIds.has(row.id)) {
      problems.push({
        id: row.id,
        message: `entry ${row.id} in FEATURES.md index is missing from ${row.areaFile}`
      })
    }
  }

  return { rows, areaResults, problems }
}

export function checkFeatures(rootDir) {
  const { areaResults, problems } = loadInventory(rootDir)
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
  const headingsOf = (rel) =>
    read(rel)
      .replace(/\r\n?/g, '\n')
      .split('\n')
      .filter((l) => l.startsWith('## '))
      .map((l) => l.slice(3).trim())

  const requiredSuites = requiredE2eSuites(rootDir)
  const seenAcIds = new Set()

  for (const { features } of areaResults) {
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
            if (!headingsOf(p).includes(text)) {
              add(`Manual heading "${text}" is not a ## heading in ${p}`)
            }
          }
        }
      }

      for (const ac of f.acceptance) {
        if (ac.id && !ac.problem) {
          if (seenAcIds.has(ac.id)) add(`duplicate AC id ${ac.id}`)
          seenAcIds.add(ac.id)
        }
        const hasAutoBlocked = ac.tags.some((t) => t.kind === 'auto-blocked')
        for (const tag of ac.tags) {
          if (tag.kind === 'auto') {
            const { file, text } = splitRef(tag.ref ?? '')
            const suitePath =
              !file.includes('/') && !file.endsWith('.mjs') ? `e2e/${file}.mjs` : file
            if (text === null || text === undefined) {
              add(`AC ${ac.id ?? ''} auto tag must read suite › "check message"`.trim())
            } else if (!exists(suitePath)) {
              add(`AC ${ac.id ?? ''} auto tag suite ${suitePath} does not exist`.trim())
            } else {
              if (!hasAutoBlocked && requiredSuites.size > 0 && !requiredSuites.has(suitePath)) {
                add(
                  `AC ${ac.id ?? ''} auto tag suite ${suitePath} is not in test:e2e:all; use auto-blocked instead`.trim()
                )
              }
              if (!literalsOf(suitePath).some((l) => l.includes(text))) {
                add(
                  `AC ${ac.id ?? ''} auto tag ${suitePath} has no check(...) message containing "${text}"`.trim()
                )
              }
            }
          } else if (tag.kind === 'auto-blocked') {
            if (!tag.ref) add(`AC ${ac.id ?? ''} auto-blocked tag needs an issue reference`.trim())
          } else if (tag.kind === 'manual') {
            const { file, text } = splitRef(tag.ref ?? '')
            const manualPath =
              !file.includes('/') && !file.endsWith('.md') ? `docs/${file}.md` : file
            if (!exists(manualPath)) {
              add(`AC ${ac.id ?? ''} manual path ${manualPath} does not exist`.trim())
            } else if (text === null || text === undefined) {
              add(`AC ${ac.id ?? ''} manual tag must read path › "heading"`.trim())
            } else if (!headingsOf(manualPath).includes(text)) {
              add(
                `AC ${ac.id ?? ''} manual heading "${text}" is not a ## heading in ${manualPath}`.trim()
              )
            }
          }
        }
      }
    }
  }
  return problems
}

/** @returns {{ totalFeatures: number, areas: { area: string, acCount: number, noneCount: number }[] }} */
export function summarizeAcceptance(rootDir) {
  const { areaResults } = loadInventory(rootDir)
  let totalFeatures = 0
  const areas = areaResults.map(({ areaFile, features }) => {
    totalFeatures += features.length
    let acCount = 0
    let noneCount = 0
    for (const f of features) {
      acCount += f.acceptance.length
      for (const ac of f.acceptance) {
        if (ac.tags.some((t) => t.kind === 'none')) noneCount++
      }
    }
    return { area: path.basename(areaFile, '.md'), acCount, noneCount }
  })
  return { totalFeatures, areas }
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
  const problems = checkFeatures(root)
  if (problems.length === 0) {
    const summary = summarizeAcceptance(root)
    console.log(`features: ${summary.totalFeatures} ok`)
    for (const { area, acCount, noneCount } of summary.areas) {
      console.log(`acceptance: ${area} ${acCount} AC, ${noneCount} [none]`)
    }
  } else {
    for (const p of problems) console.log(`${p.id ?? 'FEATURES.md'}: ${p.message}`)
    process.exit(1)
  }
}
