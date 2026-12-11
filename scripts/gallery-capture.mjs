// Captures screenshots of the dev-only UI v2 component gallery (#gallery) in real Electron.
//
// Prerequisites: built main/preload (run `npm run build` once if `out/main/index.js` is absent).
// Run: npm run gallery:capture
//
// Starts an ephemeral Vite dev server for `src/renderer` so `import.meta.env.DEV` is true,
// launches Electron via Playwright `_electron` with `linuxArgs` and a throwaway `PPT_SHARE_USER_DATA`,
// navigates to `#gallery`, and writes PNGs to `.superpowers/sdd/2026-12-07-ui-v2/gallery/`.

import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { _electron as electron, chromium } from 'playwright'
import { createServer } from 'vite'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { linuxArgs } from '../e2e/launch-args.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const outDir = path.join(root, '.superpowers/sdd/2026-12-07-ui-v2/gallery')
const lightRefHtml = path.join(root, '.superpowers/ui-v2-canvas/ds2/tmp/Components-Light.dc.html')
const darkRefHtml = path.join(root, '.superpowers/ui-v2-canvas/ds2/tmp/Components-Dark.dc.html')
const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-share-gallery-'))

const FAMILIES = [
  'button',
  'button-group',
  'toggle',
  'checkbox',
  'radio-group',
  'slider',
  'input',
  'select',
  'dropdown',
  'tabs',
  'badge',
  'tooltip',
  'notification',
  'modal',
  'progress-bar',
  'featured-icon',
  'empty-state',
  'patterns',
  'icons',
  'zoom-toolbar',
  'dock-tab-bar',
  'decks',
  'kv-block',
  'header-chips'
]
const THEMES = ['light', 'dark']
const ACCENTS = ['orange', 'violet', 'blue', 'rose', 'sand']

// Groups inside the Patterns gallery section, each captured on its own (step 2b) so a
// whole-section image clipped at a small viewport height cannot hide DialogFooter or the
// autosave states.
const PATTERN_SUB_SECTIONS = ['panel-section', 'settings-row', 'toolbar-row', 'dialog-footer']
const COMPOSITE_FAMILIES = ['dock-tab-bar', 'decks', 'header-chips']

fs.mkdirSync(outDir, { recursive: true })

async function renderCanvasReference(htmlPath, theme) {
  if (!fs.existsSync(htmlPath)) {
    console.warn(`[gallery] ${theme} reference HTML not found: ${htmlPath}`)
    return
  }
  const browser = await chromium.launch()
  try {
    const page = await browser.newPage({ viewport: { width: 1440, height: 8500 } })
    await page.goto(pathToFileURL(htmlPath).href, { waitUntil: 'networkidle' })
    await page.evaluate(() => document.fonts.ready)
    const cards = page.locator('.u-card')
    const refMap = [
      { title: 'Buttons', file: `ref-button-${theme}.png` },
      { title: 'Button group', file: `ref-button-group-${theme}.png` },
      { title: 'Toggle (switch)', file: `ref-toggle-${theme}.png` },
      { title: 'Checkbox', file: `ref-checkbox-${theme}.png` },
      { title: 'Radio group', file: `ref-radio-group-${theme}.png` },
      { title: 'Slider', file: `ref-slider-${theme}.png` },
      { title: 'Input', file: `ref-input-${theme}.png` },
      { title: 'Select', file: `ref-select-${theme}.png` },
      { title: 'Dropdown menu', file: `ref-dropdown-${theme}.png` },
      { title: 'Tabs', file: `ref-tabs-${theme}.png` },
      { title: 'Badge', file: `ref-badge-${theme}.png` },
      { title: 'Tooltip', file: `ref-tooltip-${theme}.png` },
      { title: 'Toast / notification', file: `ref-notification-${theme}.png` },
      { title: 'Modal', file: `ref-modal-${theme}.png` },
      { title: 'Progress bar', file: `ref-progress-bar-${theme}.png` },
      { title: 'Featured icon', file: `ref-featured-icon-${theme}.png` },
      { title: 'Empty state and card', file: `ref-empty-state-${theme}.png` }
    ]
    for (const { title, file } of refMap) {
      const card = cards.filter({ has: page.locator(`h2:text-is("${title}")`) }).first()
      if ((await card.count()) > 0) {
        await card.screenshot({ path: path.join(outDir, file) })
        console.log(`[gallery] saved ${file}`)
      }
    }
    await page.screenshot({
      path: path.join(outDir, `ref-components-${theme}.png`),
      clip: { x: 0, y: 0, width: 1440, height: 2200 }
    })
    console.log(`[gallery] saved ref-components-${theme}.png`)
  } finally {
    await browser.close()
  }
}

async function captureGallery() {
  const viteServer = await createServer({
    root: path.join(root, 'src/renderer'),
    resolve: {
      alias: {
        '@renderer': path.join(root, 'src/renderer/src')
      }
    },
    plugins: [react(), tailwindcss()],
    server: {
      host: '127.0.0.1',
      port: 0,
      strictPort: false
    },
    logLevel: 'silent'
  })

  await viteServer.listen()
  const address = viteServer.httpServer?.address()
  if (!address || typeof address === 'string') {
    await viteServer.close()
    throw new Error('Failed to resolve Vite dev server port')
  }
  const devUrl = `http://127.0.0.1:${address.port}/`

  let app = null
  try {
    app = await electron.launch({
      args: [...linuxArgs, root],
      cwd: root,
      env: {
        ...process.env,
        PPT_SHARE_USER_DATA: userData,
        PPT_SKIP_HOME: '1',
        ELECTRON_RENDERER_URL: devUrl
      }
    })

    const page = await app.firstWindow()
    await page.setViewportSize({ width: 1440, height: 1200 })
    await page.goto(`${devUrl}?gallery=1#gallery`, { waitUntil: 'networkidle' })
    await page.waitForSelector('[data-testid="ui-v2-gallery-root"]', { timeout: 15000 })
    await page.evaluate(() => document.fonts.ready)

    // 1. Full side-by-side gallery overview (wide viewport)
    await page.setViewportSize({ width: 2200, height: 1200 })
    await page.screenshot({ path: path.join(outDir, 'gallery-side-by-side.png') })
    console.log('[gallery] saved gallery-side-by-side.png')

    // 2. Single-column 1440px captures per family x theme (matches canvas board width)
    await page.setViewportSize({ width: 1440, height: 1200 })
    for (const theme of THEMES) {
      await page
        .locator(`[data-key="${theme}"], button:text-is("${theme === 'light' ? 'Light' : 'Dark'}")`)
        .first()
        .click()
      await page.waitForSelector(`[data-gallery-column="${theme}"]`)

      for (const family of FAMILIES) {
        const section = page.locator(
          `[data-gallery-column="${theme}"] [data-gallery-section="${family}"]`
        )
        const file = `${family}-${theme}.png`
        await section.screenshot({ path: path.join(outDir, file) })
        console.log(`[gallery] saved ${file}`)
      }

      // 2b. Tall pattern groups as their own images, so DialogFooter and the autosave
      // states are not lost when the whole-section image is clipped by a small viewport.
      for (const sub of PATTERN_SUB_SECTIONS) {
        const group = page.locator(
          `[data-gallery-column="${theme}"] [data-gallery-section="patterns"] [data-gallery-pattern="${sub}"]`
        )
        if ((await group.count()) > 0) {
          const file = `${sub}-${theme}.png`
          await group.screenshot({ path: path.join(outDir, file) })
          console.log(`[gallery] saved ${file}`)
        }
      }
    }

    // 3. Accent presets for Button and Badge (light and dark)
    for (const accent of ACCENTS) {
      await page.locator(`[data-accent-option="${accent}"]`).click()
      for (const theme of THEMES) {
        await page
          .locator(`button:text-is("${theme === 'light' ? 'Light' : 'Dark'}")`)
          .first()
          .click()
        await page.waitForSelector(`[data-gallery-column="${theme}"][data-accent="${accent}"]`)
        for (const family of ['button', 'badge']) {
          const section = page.locator(
            `[data-gallery-column="${theme}"] [data-gallery-section="${family}"]`
          )
          const file = `${family}-${theme}-${accent}.png`
          await section.screenshot({ path: path.join(outDir, file) })
          console.log(`[gallery] saved ${file}`)
        }
      }
    }

    // 4. Square panel style and compact density captures for composites (default orange accent)
    await page.locator('[data-accent-option="orange"]').click()
    await page.locator('[data-panel-style-option="square"]').click()
    await page.locator('[data-density-option="standard"]').click()
    for (const theme of THEMES) {
      await page
        .locator(`button:text-is("${theme === 'light' ? 'Light' : 'Dark'}")`)
        .first()
        .click()
      await page.waitForSelector(
        `[data-gallery-column="${theme}"][data-panel-style="square"][data-density="standard"]`
      )
      for (const family of COMPOSITE_FAMILIES) {
        const section = page.locator(
          `[data-gallery-column="${theme}"] [data-gallery-section="${family}"]`
        )
        const file = `${family}-${theme}-square.png`
        await section.screenshot({ path: path.join(outDir, file) })
        console.log(`[gallery] saved ${file}`)
      }
    }

    await page.locator('[data-panel-style-option="rounded"]').click()
    await page.locator('[data-density-option="compact"]').click()
    for (const theme of THEMES) {
      await page
        .locator(`button:text-is("${theme === 'light' ? 'Light' : 'Dark'}")`)
        .first()
        .click()
      await page.waitForSelector(
        `[data-gallery-column="${theme}"][data-panel-style="rounded"][data-density="compact"]`
      )
      for (const family of COMPOSITE_FAMILIES) {
        const section = page.locator(
          `[data-gallery-column="${theme}"] [data-gallery-section="${family}"]`
        )
        const file = `${family}-${theme}-compact.png`
        await section.screenshot({ path: path.join(outDir, file) })
        console.log(`[gallery] saved ${file}`)
      }
    }
  } finally {
    if (app) await app.close()
    await viteServer.close()
    fs.rmSync(userData, { recursive: true, force: true })
  }
}

await renderCanvasReference(lightRefHtml, 'light')
await renderCanvasReference(darkRefHtml, 'dark')
await captureGallery()
console.log(`[gallery] done -> ${outDir}`)
