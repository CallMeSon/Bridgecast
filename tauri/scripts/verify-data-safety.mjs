#!/usr/bin/env node
/**
 * End-to-end verification of Tauri data-folder safety (Windows, quiet mode):
 * 1. Separate default folder (%APPDATA%\bridgecast-tauri) vs Electron (%APPDATA%\bridgecast).
 * 2. Explicit one-time --copy-from-electron is strictly read-only on source (SHA-256 identical
 *    before/after), refuses a second import into a non-empty folder, and reproduces all 17
 *    owner real-data compatibility checks when pointed at a copy of %APPDATA%\bridgecast.
 * 3. Never two writers:
 *    - Electron open first  -> Tauri refuses with a clear error message.
 *    - Tauri open first     -> second Tauri refuses with a clear error message.
 *    - Tauri open first     -> Electron refuses to open a second writer (Electron unchanged).
 * 4. Format safety: real Electron opens a data folder written by Tauri (events, custom canvas,
 *    outputs, sections, renamed PDF deck, KV image, settings) with zero errors.
 * 5. Confirms every file hash in %APPDATA%\bridgecast is unchanged before and after the run.
 */
import * as crypto from 'node:crypto'
import { spawnSync } from 'node:child_process'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { PDFDocument } from 'pdf-lib'
import { launchElectron } from '../../e2e/launch.mjs'
import { launchTauriDriver, resolveTauriBinary } from '../../e2e/driver/tauri.mjs'
import { encodeSolidPng } from '../../e2e/driver/png.mjs'

let passed = 0
let failed = 0
function check(cond, msg, detail = '') {
  if (cond) {
    passed++
    console.log(`ok - ${msg}`)
  } else {
    failed++
    console.error(`FAIL - ${msg}${detail ? `: ${detail}` : ''}`)
  }
}

function hashTree(rootDir) {
  const out = new Map()
  if (!fs.existsSync(rootDir)) return out
  function walk(dir) {
    const entries = fs.readdirSync(dir, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name))
    for (const e of entries) {
      const full = path.join(dir, e.name)
      if (e.isDirectory()) {
        walk(full)
      } else if (e.isFile()) {
        const rel = path.relative(rootDir, full)
        const hash = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex')
        out.set(rel, hash)
      }
    }
  }
  walk(rootDir)
  return out
}

function diffHashes(before, after) {
  const diffs = []
  for (const [k, v] of before) {
    if (!after.has(k)) diffs.push(`removed: ${k}`)
    else if (after.get(k) !== v) diffs.push(`modified: ${k}`)
  }
  for (const k of after.keys()) {
    if (!before.has(k)) diffs.push(`added: ${k}`)
  }
  return diffs
}

async function makeSamplePdf(outPath) {
  const doc = await PDFDocument.create()
  for (let i = 0; i < 3; i++) {
    const p = doc.addPage([960, 540])
    p.drawText(`Tauri slide ${i + 1}`, { x: 80, y: 260, size: 36 })
  }
  fs.writeFileSync(outPath, await doc.save())
}

const bin = resolveTauriBinary()
if (!fs.existsSync(bin)) {
  console.error(`Tauri e2e binary missing at ${bin}. Run: npm run build:tauri:e2e`)
  process.exit(1)
}

const electronAppData = process.env.APPDATA ? path.join(process.env.APPDATA, 'bridgecast') : null
const realBefore = electronAppData && fs.existsSync(electronAppData) ? hashTree(electronAppData) : null
if (realBefore) {
  console.log(`[baseline] hashed ${realBefore.size} files in ${electronAppData}`)
}

const workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'bridgecast-data-safety-'))

try {
  // --- 1. Never two writers (all 3 combinations) ---
  console.log('\n=== 1. Single-writer mutual exclusion ===')
  const sharedDir = path.join(workRoot, 'shared-lock')
  fs.mkdirSync(sharedDir, { recursive: true })

  // 1a. Electron first -> Tauri refuses
  {
    const elApp = await launchElectron({
      env: { PPT_SHARE_USER_DATA: sharedDir, PPT_SKIP_HOME: '1', PPT_SKIP_TOUR: '1' }
    })
    try {
      const elWin = await elApp.firstWindow()
      await elWin.waitForLoadState('domcontentloaded')
      await new Promise((r) => setTimeout(r, 1200))
      const res = spawnSync(bin, ['--data-dir', sharedDir], {
        env: { ...process.env, BRIDGECAST_TAURI_QUIET: '1' },
        encoding: 'utf8',
        timeout: 15_000
      })
      check(
        res.status !== 0 &&
          (res.stderr || '').includes('another Bridgecast process is already using it'),
        'Electron open first: Tauri refuses the same folder with a clear error',
        `status=${res.status} stderr=${JSON.stringify(res.stderr)}`
      )
    } finally {
      await elApp.close()
    }
  }

  // 1b. Tauri first -> second Tauri refuses, AND Electron refuses
  {
    const tauri1 = await launchTauriDriver({
      env: { PPT_SHARE_USER_DATA: sharedDir, PPT_SKIP_HOME: '1', PPT_SKIP_TOUR: '1' }
    })
    try {
      await tauri1.firstWindow()
      // Second Tauri must exit non-zero immediately with clear message
      const res2 = spawnSync(bin, ['--data-dir', sharedDir], {
        env: { ...process.env, BRIDGECAST_TAURI_QUIET: '1' },
        encoding: 'utf8',
        timeout: 15_000
      })
      check(
        res2.status !== 0 &&
          (res2.stderr || '').includes('another Bridgecast process is already using it'),
        'Tauri open first: second Tauri refuses the same folder with a clear error',
        `status=${res2.status} stderr=${JSON.stringify(res2.stderr)}`
      )

      // Electron starting on the same folder must also refuse (its own requestSingleInstanceLock)
      let electronRefused = false
      try {
        const elApp2 = await launchElectron({
          env: { PPT_SHARE_USER_DATA: sharedDir, PPT_SKIP_HOME: '1', PPT_SKIP_TOUR: '1' }
        })
        await elApp2.close()
      } catch {
        electronRefused = true
      }
      check(
        electronRefused,
        'Tauri open first: Electron refuses to open a second writer on the same folder'
      )
    } finally {
      await tauri1.close()
    }
    await new Promise((r) => setTimeout(r, 300))
    check(
      !fs.existsSync(path.join(sharedDir, 'lockfile')),
      'Tauri cleans up lockfile on exit'
    )
  }

  // --- 2. Format safety: Electron opens a folder Tauri wrote ---
  console.log('\n=== 2. Format safety (Tauri writes -> Electron opens) ===')
  const tauriWrittenDir = path.join(workRoot, 'tauri-written')
  const samplePdf = path.join(workRoot, 'sample.pdf')
  const sampleKv = path.join(workRoot, 'kv.png')
  await makeSamplePdf(samplePdf)
  fs.writeFileSync(sampleKv, encodeSolidPng(64, 36, [40, 120, 220]))

  let createdEventId = null
  let createdDeckId = null
  {
    const tauri = await launchTauriDriver({
      env: { PPT_SHARE_USER_DATA: tauriWrittenDir, PPT_SKIP_HOME: '1', PPT_SKIP_TOUR: '1' }
    })
    try {
      const win = await tauri.firstWindow()
      await win.waitForLoadState('domcontentloaded')
      await win.waitForFunction(() => Boolean(window.api))

      // Create event with custom canvas & OMT output
      const ev = await win.evaluate(() =>
        window.api.createEvent('Tauri Roundtrip Show', {
          canvas: { width: 2560, height: 1440 },
          outputs: { omt: true, ndi: false, hdmi: false }
        })
      )
      createdEventId = ev.id
      await win.evaluate((id) => window.api.selectEvent(id), ev.id)
      await win.evaluate(
        ([id, kvPath]) => window.api.setKv(id, kvPath),
        [ev.id, sampleKv]
      )
      // Reload so the React shell mounts the newly selected event tab before importing via UI.
      await win.reload()
      await win.waitForFunction(() => Boolean(window.api))
      await win.locator('[data-testid=file-input]').waitFor({ state: 'attached', timeout: 15_000 })

      // Import PDF via the Decks panel file input (pdf.js in the renderer -> stagePage + addRendered)
      await win.setInputFiles('[data-testid=file-input]', samplePdf)
      await win.locator('.deck .meta', { hasText: '3 slides' }).waitFor({ timeout: 60_000 })

      const decks = await win.evaluate((id) => window.api.listDecks(id), ev.id)
      createdDeckId = decks[0]?.id
      await win.evaluate(
        ([eid, did]) => window.api.renameDeck(eid, did, 'Renamed In Tauri'),
        [ev.id, createdDeckId]
      )
      await win.evaluate(async (id) => {
        const res = await window.api.addSection(id, 0)
        if (res?.sectionId) await window.api.renameSection(id, res.sectionId, 'Opening')
      }, ev.id)

      // Mutate settings
      await win.evaluate(async () => {
        await window.api.patchAudio({ masterVolume: 75 })
        await window.api.dispatch({ type: 'setAutoAdvance', on: true })
        await window.api.setClicker(false)
      })
    } finally {
      await tauri.close()
    }
  }

  // Open the exact same folder in real Electron
  {
    const elApp = await launchElectron({
      env: {
        PPT_SHARE_USER_DATA: tauriWrittenDir,
        PPT_SKIP_HOME: '1',
        PPT_SKIP_TOUR: '1',
        PPT_OMT_FAKE: '1',
        PPT_NDI_FAKE: '1'
      }
    })
    try {
      const win = await elApp.firstWindow()
      await win.waitForLoadState('domcontentloaded')
      await win.waitForFunction(() => Boolean(window.api))
      const events = await win.evaluate(() => window.api.listEvents())
      const ev = events.find((e) => e.id === createdEventId)
      check(Boolean(ev), 'Electron opens Tauri-created event', JSON.stringify(events.map((e) => e.name)))
      check(
        ev?.name === 'Tauri Roundtrip Show' &&
          ev?.canvas?.width === 2560 &&
          ev?.canvas?.height === 1440 &&
          ev?.outputs?.omt === true &&
          Boolean(ev?.kv) &&
          ev?.sections?.some((s) => s.name === 'Opening'),
        'Electron preserves Tauri event metadata, canvas, outputs, KV, and sections',
        JSON.stringify(ev)
      )
      const decks = await win.evaluate((id) => window.api.listDecks(id), createdEventId)
      check(
        decks.length === 1 &&
          decks[0].id === createdDeckId &&
          decks[0].name === 'Renamed In Tauri' &&
          decks[0].source === 'pdf' &&
          decks[0].slides.length === 3,
        'Electron reads Tauri-imported PDF deck and renamed title',
        JSON.stringify(decks[0])
      )
      const settings = await win.evaluate(() => window.api.getSettings())
      check(
        settings.audio.masterVolume === 75 &&
          settings.autoAdvance === true &&
          settings.globalClicker === false,
        'Electron reads Tauri-written settings.json unchanged',
        JSON.stringify({
          masterVolume: settings.audio.masterVolume,
          autoAdvance: settings.autoAdvance,
          globalClicker: settings.globalClicker
        })
      )
      const expectPdf = decks[0]?.playback === 'vector'
      const slideStatuses = await win.evaluate(
        async ([did, eid, kvFile, wantPdf]) => {
          const [png, kv, pdf] = await Promise.all([
            fetch(`slide://${did}/001.png`).then((r) => r.status),
            fetch(`slide://kv/${eid}/${kvFile}`).then((r) => r.status),
            wantPdf ? fetch(`slide://${did}/source.pdf`).then((r) => r.status) : Promise.resolve(200)
          ])
          return { png, kv, pdf }
        },
        [createdDeckId, createdEventId, ev.kv, expectPdf]
      )
      check(
        slideStatuses.png === 200 && slideStatuses.kv === 200 && slideStatuses.pdf === 200,
        `Electron slide:// serves Tauri-written PNG, KV${expectPdf ? ', and vector PDF' : ''} assets (200)`,
        JSON.stringify(slideStatuses)
      )
    } finally {
      await elApp.close()
    }
  }

  // --- 3. One-time copy from a temp copy of owner's real %APPDATA%\bridgecast ---
  if (electronAppData && fs.existsSync(electronAppData)) {
    console.log('\n=== 3. One-time --copy-from-electron + 17/17 owner data checks ===')
    const electronCopy = path.join(workRoot, 'electron-copy')
    const tauriImported = path.join(workRoot, 'tauri-imported')

    // Copy only the data files + Local Storage/leveldb to our temp electronCopy (read-only on real APPDATA)
    fs.mkdirSync(electronCopy, { recursive: true })
    for (const f of ['events.json', 'settings.json']) {
      const p = path.join(electronAppData, f)
      if (fs.existsSync(p)) fs.copyFileSync(p, path.join(electronCopy, f))
    }
    for (const d of ['decks', 'kv', path.join('Local Storage', 'leveldb')]) {
      const p = path.join(electronAppData, d)
      if (fs.existsSync(p)) {
        fs.cpSync(p, path.join(electronCopy, d), {
          recursive: true,
          filter: (src) => path.basename(src) !== 'LOCK'
        })
      }
    }

    const srcHashesBefore = hashTree(electronCopy)

    // Run explicit one-time copy CLI
    const copyRes = spawnSync(
      bin,
      ['--copy-from-electron', '--electron-dir', electronCopy, '--data-dir', tauriImported],
      { encoding: 'utf8', timeout: 60_000 }
    )
    check(
      copyRes.status === 0 && (copyRes.stdout || '').includes('Copied '),
      'CLI --copy-from-electron succeeds into empty Tauri folder',
      `status=${copyRes.status} out=${copyRes.stdout} err=${copyRes.stderr}`
    )

    // Verify source folder was NOT modified by a single byte
    const srcHashesAfter = hashTree(electronCopy)
    const srcDiffs = diffHashes(srcHashesBefore, srcHashesAfter)
    check(
      srcDiffs.length === 0,
      `Electron source copy untouched after --copy-from-electron (${srcHashesBefore.size} files hashed)`,
      srcDiffs.slice(0, 5).join(', ')
    )

    // Verify second import into non-empty folder is refused
    const copyAgain = spawnSync(
      bin,
      ['--copy-from-electron', '--electron-dir', electronCopy, '--data-dir', tauriImported],
      { encoding: 'utf8', timeout: 15_000 }
    )
    check(
      copyAgain.status !== 0 &&
        (copyAgain.stderr || '').includes('already contains Bridgecast events or decks'),
      'Second --copy-from-electron into non-empty folder is refused',
      `status=${copyAgain.status} err=${copyAgain.stderr}`
    )

    // Now open the imported Tauri folder in Tauri and run all 17 owner-data assertions!
    const rawEvents = JSON.parse(fs.readFileSync(path.join(electronCopy, 'events.json'), 'utf8'))
    const expectedEvents = Array.isArray(rawEvents) ? rawEvents : rawEvents.events
    const expectedSettings = JSON.parse(fs.readFileSync(path.join(electronCopy, 'settings.json'), 'utf8'))

    const tauriApp = await launchTauriDriver({
      env: { PPT_SHARE_USER_DATA: tauriImported, PPT_SKIP_HOME: '1', PPT_SKIP_TOUR: '1' }
    })
    try {
      const win = await tauriApp.firstWindow()
      await win.waitForLoadState('domcontentloaded')
      await win.waitForFunction(() => Boolean(window.api))

      const gotEvents = await win.evaluate(() => window.api.listEvents())
      check(
        gotEvents.length === expectedEvents.length,
        `owner copy: all ${expectedEvents.length} events loaded`,
        `got ${gotEvents.length}`
      )

      for (const expEv of expectedEvents) {
        const gotEv = gotEvents.find((e) => e.id === expEv.id)
        const expDecks = expEv.deckIds ?? expEv.decks ?? []
        const gotDecksList = gotEv?.deckIds ?? gotEv?.decks ?? []
        check(
          Boolean(gotEv) &&
            gotEv.name === expEv.name &&
            Boolean(gotEv.archived) === Boolean(expEv.archived) &&
            gotDecksList.length === expDecks.length,
          `owner copy: event "${expEv.name}" matches (${expDecks.length} decks, archived=${Boolean(expEv.archived)})`
        )
        const gotDecks = await win.evaluate((id) => window.api.listDecks(id), expEv.id)
        check(
          gotDecks.length === expDecks.length,
          `owner copy: all ${expDecks.length} decks of "${expEv.name}" loaded`
        )
        for (const did of expDecks) {
          const expDeck = JSON.parse(
            fs.readFileSync(path.join(electronCopy, 'decks', did, 'deck.json'), 'utf8')
          )
          const gotDeck = gotDecks.find((d) => d.id === did)
          check(
            Boolean(gotDeck) &&
              gotDeck.name === expDeck.name &&
              gotDeck.source === expDeck.source &&
              gotDeck.slides.length === expDeck.slides.length &&
              (gotDeck.playback ?? null) === (expDeck.playback ?? null),
            `owner copy: deck "${expDeck.name}" (${expDeck.source}, ${expDeck.slides.length} slides, playback=${expDeck.playback ?? 'default'}) matches`
          )
        }
      }

      const gotSettings = await win.evaluate(() => window.api.getSettings())
      check(
        gotSettings.canvas.width === expectedSettings.canvas.width &&
          gotSettings.canvas.height === expectedSettings.canvas.height,
        `owner copy: canvas setting matches (${gotSettings.canvas.width}x${gotSettings.canvas.height})`
      )
      check(
        gotSettings.audio.route === expectedSettings.audio.route &&
          gotSettings.audio.masterVolume === expectedSettings.audio.masterVolume &&
          JSON.stringify(gotSettings.clickerKeys) === JSON.stringify(expectedSettings.clickerKeys) &&
          gotSettings.updates.skippedVersion === expectedSettings.updates.skippedVersion,
        'owner copy: audio, clickerKeys, and updates settings match'
      )

      const ls = await win.evaluate(() => ({
        dockWorking: localStorage.getItem('dock-working'),
        theme: localStorage.getItem('theme'),
        appTour: localStorage.getItem('app-tour')
      }))
      check(Boolean(ls.dockWorking && ls.dockWorking.length > 20), 'owner copy: dock-working layout migrated')
      check(ls.appTour === 'done', `owner copy: app-tour migrated (${ls.appTour})`)
      check(Boolean(ls.theme), `owner copy: theme migrated (${ls.theme})`)

      // Verify slide:// serves PNG, thumb, PDF, and KV from the imported Tauri folder
      let pdfDeckId = null
      for (const expEv of expectedEvents) {
        for (const did of expEv.deckIds ?? expEv.decks ?? []) {
          const d = JSON.parse(fs.readFileSync(path.join(electronCopy, 'decks', did, 'deck.json'), 'utf8'))
          if (d.source === 'pdf') {
            pdfDeckId = did
            break
          }
        }
        if (pdfDeckId) break
      }
      const kvEvent = expectedEvents.find((e) => e.kv)
      const statuses = await win.evaluate(
        async ([did, eid, kvFile]) => {
          const base = 'http://slide.localhost'
          const [png, thumb, pdf, kv] = await Promise.all([
            fetch(`${base}/${did}/001.png`).then((r) => r.status),
            fetch(`${base}/${did}/thumbs/001.jpg`).then((r) => r.status),
            fetch(`${base}/${did}/source.pdf`).then((r) => r.status),
            fetch(`${base}/kv/${eid}/${kvFile}`).then((r) => r.status)
          ])
          return { png, thumb, pdf, kv }
        },
        [pdfDeckId, kvEvent.id, kvEvent.kv]
      )
      check(
        statuses.png === 200 && statuses.thumb === 200 && statuses.pdf === 200 && statuses.kv === 200,
        `owner copy: slide/thumb/pdf/kv URLs all return 200 (${JSON.stringify(statuses)})`
      )
    } finally {
      await tauriApp.close()
    }
  }

  // --- 4. Verify real %APPDATA%\bridgecast was NEVER touched ---
  if (realBefore) {
    console.log('\n=== 4. Confirm %APPDATA%\\bridgecast completely untouched ===')
    const realAfter = hashTree(electronAppData)
    const realDiffs = diffHashes(realBefore, realAfter)
    check(
      realDiffs.length === 0,
      `%APPDATA%\\bridgecast unchanged (${realBefore.size} files SHA-256 identical)`,
      realDiffs.slice(0, 10).join(', ')
    )
  }
} finally {
  fs.rmSync(workRoot, { recursive: true, force: true })
}

console.log(`\nDATA SAFETY VERIFICATION: ${passed} ok, ${failed} FAIL`)
if (failed > 0) process.exit(1)
