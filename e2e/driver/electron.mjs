// Electron backend for the shared E2E driver.
// Wraps launchElectron (Playwright _electron) behind the backend-agnostic AppDriver interface.
import { launchElectron } from '../launch.mjs'
import { castPage, matchPageByTitle } from './pages.mjs'

export async function launchElectronDriver(options = {}) {
  const app = await launchElectron(options)

  async function resolveBrowserWindow(target) {
    if (target && typeof target === 'object' && typeof target.evaluate === 'function') {
      return app.browserWindow(target)
    }
    return null
  }

  return {
    backend: 'electron',
    raw: app,

    firstWindow: (opts) => app.firstWindow(opts),
    windows: () => app.windows(),
    on: (event, listener) => app.on(event, listener),
    waitForEvent: (event, opts) => app.waitForEvent(event, opts),
    close: () => app.close(),

    // Native windows whose page URL starts with `urlPrefix` (pop-outs, ...).
    async nativeWindows(urlPrefix = '') {
      return app.evaluate(({ BrowserWindow }, u) => {
        return BrowserWindow.getAllWindows()
          .filter(
            (w) =>
              !w.isDestroyed() &&
              w.webContents.getURL().startsWith(u) &&
              (u.includes('#/') || !/#\/(output|prepare)/.test(w.webContents.getURL()))
          )
          .map((w) => ({
            url: w.webContents.getURL(),
            title: w.getTitle(),
            bounds: w.getBounds(),
            visible: w.isVisible(),
            minimized: w.isMinimized()
          }))
      }, urlPrefix)
    },

    /** `opts.outer`: size the whole window, not its page (Tauri's set_size always sizes the page). */
    async setContentSizeOf(urlPrefix, width, height, opts = {}) {
      await app.evaluate(
        ({ BrowserWindow }, [u, w, h, outer]) => {
          const win = BrowserWindow.getAllWindows().find(
            (x) => !x.isDestroyed() && x.webContents.getURL().startsWith(u)
          )
          if (outer) win?.setSize(w, h)
          else win?.setContentSize(w, h)
        },
        [urlPrefix, width, height, !!opts.outer]
      )
    },

    async setBoundsOf(urlPrefix, b) {
      await app.evaluate(
        ({ BrowserWindow }, [u, box]) => {
          BrowserWindow.getAllWindows()
            .find((x) => !x.isDestroyed() && x.webContents.getURL().startsWith(u))
            ?.setBounds(box)
        },
        [urlPrefix, b]
      )
    },

    async getBackgroundColorOf(urlPrefix) {
      return app.evaluate(({ BrowserWindow }, u) => {
        return BrowserWindow.getAllWindows()
          .find((x) => !x.isDestroyed() && x.webContents.getURL().startsWith(u))
          ?.getBackgroundColor()
      }, urlPrefix)
    },

    /** state: 'minimize' (hide on Linux, which has no minimise under xvfb) | 'restore' */
    async setWindowStateOf(urlPrefix, state, opts = {}) {
      return app.evaluate(
        ({ BrowserWindow }, [u, st, quiet]) => {
          const w = BrowserWindow.getAllWindows().find(
            (x) => !x.isDestroyed() && x.webContents.getURL().startsWith(u)
          )
          if (!w) return null
          if (st === 'minimize') {
            if (process.platform === 'linux') w.hide()
            else w.minimize()
            return process.platform === 'linux' ? 'hide' : 'minimize'
          }
          if (quiet) w.showInactive()
          else w.show()
          w.restore()
          return 'restore'
        },
        [urlPrefix, state, !!opts.quiet]
      )
    },

    async closeWindowOf(urlPrefix) {
      await app.evaluate(({ BrowserWindow }, u) => {
        BrowserWindow.getAllWindows()
          .find((x) => !x.isDestroyed() && x.webContents.getURL().startsWith(u))
          ?.close()
      }, urlPrefix)
    },

    async setWindowSize(target, width, height, opts = {}) {
      const bw = await resolveBrowserWindow(target)
      if (bw) {
        await bw.evaluate(
          (w, [cw, ch, mw, mh, outer]) => {
            if (mw != null && mh != null) w.setMinimumSize(mw, mh)
            if (outer) w.setSize(cw, ch)
            else w.setContentSize(cw, ch)
          },
          [width, height, opts.minWidth ?? null, opts.minHeight ?? null, Boolean(opts.outer)]
        )
        return
      }
      const title = typeof target === 'object' && target?.title ? target.title : null
      await app.evaluate(
        ({ BrowserWindow }, [t, cw, ch, mw, mh, outer]) => {
          const all = BrowserWindow.getAllWindows().filter((x) => !x.isDestroyed())
          const w = t
            ? all.find((x) => x.getTitle() === t)
            : all.find(
                (x) => x.getTitle() !== 'Bridgecast HDMI' && x.getTitle() !== 'Bridgecast OMT'
              )
          if (!w) throw new Error(`Window not found for setWindowSize (${t ?? 'operator'})`)
          if (mw != null && mh != null) w.setMinimumSize(mw, mh)
          if (outer) w.setSize(cw, ch)
          else w.setContentSize(cw, ch)
        },
        [title, width, height, opts.minWidth ?? null, opts.minHeight ?? null, Boolean(opts.outer)]
      )
    },

    async getWindowSize(target, opts = {}) {
      const bw = await resolveBrowserWindow(target)
      if (bw)
        return bw.evaluate(
          (w, outer) => (outer ? w.getSize() : w.getContentSize()),
          Boolean(opts.outer)
        )
      const title = typeof target === 'object' && target?.title ? target.title : null
      return app.evaluate(
        ({ BrowserWindow }, [t, outer]) => {
          const all = BrowserWindow.getAllWindows().filter((x) => !x.isDestroyed())
          const w = t
            ? all.find((x) => x.getTitle() === t)
            : all.find(
                (x) => x.getTitle() !== 'Bridgecast HDMI' && x.getTitle() !== 'Bridgecast OMT'
              )
          if (!w) throw new Error(`Window not found for getWindowSize (${t ?? 'operator'})`)
          return outer ? w.getSize() : w.getContentSize()
        },
        [title, Boolean(opts.outer)]
      )
    },

    async closeWindow(title) {
      await app.evaluate(({ BrowserWindow }, t) => {
        const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && x.getTitle() === t)
        w?.close()
      }, title)
    },

    async listWindowsByTitle(title) {
      return app.evaluate(({ BrowserWindow }, t) => {
        return BrowserWindow.getAllWindows()
          .filter((w) => !w.isDestroyed() && w.getTitle() === t)
          .map((w) => ({
            bounds: w.getBounds(),
            visible: w.isVisible(),
            focusable: w.isFocusable(),
            focused: w.isFocused(),
            onTop: w.isAlwaysOnTop(),
            offscreen: w.webContents.isOffscreen(),
            url: w.webContents.getURL()
          }))
      }, title)
    },

    async evalInWindow(title, jsSource) {
      return app.evaluate(
        ({ BrowserWindow }, [t, src]) => {
          const w = BrowserWindow.getAllWindows().find(
            (x) => !x.isDestroyed() && x.getTitle() === t
          )
          if (!w) return null
          return w.webContents.executeJavaScript(src)
        },
        [title, jsSource]
      )
    },

    async castWindow(title) {
      const page = matchPageByTitle(app.windows(), title)
      if (!page) throw new Error(`no window "${title}" to record`)
      return castPage(page)
    },

    async captureWindowPng(title) {
      const b64 = await app.evaluate(async ({ BrowserWindow }, t) => {
        const w = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && x.getTitle() === t)
        if (!w) return null
        const img = await w.webContents.capturePage()
        const { width, height } = img.getSize()
        return width && height ? img.toPNG().toString('base64') : null
      }, title)
      return b64 ? Buffer.from(b64, 'base64') : null
    },

    async sampleWindowPixels(title, points, refW, refH, opts = {}) {
      const wantPng = Boolean(opts.savePng)
      for (let attempt = 1; ; attempt++) {
        try {
          const f = await app.evaluate(
            async ({ BrowserWindow }, [t, pts, fw, fh, png]) => {
              const w = BrowserWindow.getAllWindows().find(
                (x) => !x.isDestroyed() && x.getTitle() === t
              )
              if (!w) return null
              const img = await w.webContents.capturePage()
              const { width, height } = img.getSize()
              if (!width || !height) return null
              const bmp = img.toBitmap() // BGRA
              const px = pts.map(([x, y]) => {
                const sx = Math.min(width - 1, Math.floor((x * width) / fw))
                const sy = Math.min(height - 1, Math.floor((y * height) / fh))
                const i = (sy * width + sx) * 4
                return [bmp[i + 2], bmp[i + 1], bmp[i]]
              })
              return { width, height, px, png: png ? img.toPNG().toString('base64') : null }
            },
            [title, points, refW, refH, wantPng]
          )
          if (!f) return null
          return {
            width: f.width,
            height: f.height,
            px: f.px,
            png: f.png ? Buffer.from(f.png, 'base64') : null
          }
        } catch (e) {
          if (attempt >= 3 || !/garbage collected/.test(String(e))) throw e
        }
      }
    },

    async sampleWindowLuminanceLoop(excludeTitle, points, iw, ih, ms) {
      return app.evaluate(
        async ({ BrowserWindow }, [title, ps, wRef, hRef, dur]) => {
          const w = BrowserWindow.getAllWindows().find(
            (x) => !x.isDestroyed() && x.getTitle() !== title
          )
          const out = []
          const end = Date.now() + dur
          while (Date.now() < end) {
            const img = await w.webContents.capturePage()
            const { width, height } = img.getSize()
            const bmp = img.toBitmap()
            const lums = ps.map(([x, y]) => {
              const sx = Math.min(width - 1, Math.floor((x * width) / wRef))
              const sy = Math.min(height - 1, Math.floor((y * height) / hRef))
              const i = (sy * width + sx) * 4
              return Math.max(bmp[i], bmp[i + 1], bmp[i + 2])
            })
            out.push(Math.max(...lums))
          }
          return out
        },
        [excludeTitle, points, iw, ih, ms]
      )
    },

    async crashWindowRenderer(title) {
      await app.evaluate(({ BrowserWindow }, t) => {
        BrowserWindow.getAllWindows()
          .find((w) => !w.isDestroyed() && w.getTitle() === t)
          ?.webContents.forcefullyCrashRenderer()
      }, title)
    },

    async getDisplays() {
      return app.evaluate(({ screen }) => ({
        primary: screen.getPrimaryDisplay().id,
        primaryDisplay: {
          id: screen.getPrimaryDisplay().id,
          label: screen.getPrimaryDisplay().label,
          bounds: screen.getPrimaryDisplay().bounds
        },
        all: screen.getAllDisplays().map((d) => ({
          id: d.id,
          label: d.label,
          bounds: d.bounds
        }))
      }))
    },

    /** Web host page state per deck (`__pptWeb`, only under PPT_OUTPUT_DUMP). */
    async getWebDebug() {
      return app.evaluate(() => globalThis.__pptWeb)
    },

    /** The fake page helper: `{ ready }`. */
    async getWebEngine() {
      return app.evaluate(() => globalThis.__pptWebEngine)
    },

    async killWebEngine() {
      await app.evaluate(() => globalThis.__pptWebEngine.kill())
    },

    /** An output reports the first captured frame of the deck's page (no capture under test). */
    async webFrame(deckId) {
      await app.evaluate((_e, id) => globalThis.__pptWebFrame(id), deckId)
    },

    /** The network output's debug snapshot (`__pptOmt`, only under PPT_OUTPUT_DUMP). */
    async getOmtDebug() {
      return app.evaluate(() => globalThis.__pptOmt)
    },

    /** What the fake OMT and NDI targets received (`__pptNet`). */
    async getNetDebug() {
      return app.evaluate(() => globalThis.__pptNet)
    },

    /** Quits the app and reports how it ended: { exited, code, signal, ms }. */
    async quitAndWait(timeoutMs = 10_000) {
      const proc = app.process()
      const exited = new Promise((resolve) =>
        proc.once('exit', (code, signal) => resolve({ code, signal }))
      )
      const t0 = Date.now()
      await app.evaluate(({ app: a }) => a.quit()).catch(() => undefined)
      const r = await Promise.race([
        exited,
        new Promise((resolve) => setTimeout(() => resolve(null), timeoutMs))
      ])
      return {
        exited: r !== null,
        code: r?.code ?? null,
        signal: r?.signal ?? null,
        ms: Date.now() - t0
      }
    },

    async getHdmiDebug() {
      return app.evaluate(() => globalThis.__pptHdmi)
    },

    async setFakeDisplays(list) {
      await app.evaluate((_e, l) => globalThis.__pptHdmiFakeDisplays(l), list)
    },

    async getQuietInfo() {
      return app.evaluate(() => globalThis.__pptQuiet ?? { active: false, shiftX: 0 })
    },

    async setDispatchError(message) {
      if (message) {
        await app.evaluate(({ ipcMain }, msg) => {
          const h = ipcMain._invokeHandlers
          if (!globalThis.__realDispatch) {
            globalThis.__realDispatch = h.get('program:dispatch')
          }
          h.set('program:dispatch', () => {
            throw new Error(msg)
          })
        }, message)
      } else {
        await app.evaluate(({ ipcMain }) => {
          if (globalThis.__realDispatch) {
            ipcMain._invokeHandlers.set('program:dispatch', globalThis.__realDispatch)
            delete globalThis.__realDispatch
          }
        })
      }
    },

    async setFakePptxImport(config) {
      if (config) {
        await app.evaluate((_e, { png, msg }) => {
          const fsMod = process.mainModule.require('node:fs')
          const pathMod = process.mainModule.require('node:path')
          globalThis.__pptFakeImportPptx = async (file, outDir) => {
            fsMod.mkdirSync(outDir, { recursive: true })
            const slidePng = pathMod.join(outDir, '001.png')
            fsMod.copyFileSync(png, slidePng)
            return {
              name: pathMod.basename(file).replace(/\.pptx$/i, ''),
              width: 640,
              height: 360,
              slides: [{ pngPath: slidePng, notes: '' }],
              pdfPath: '',
              isStatic: true,
              sourcePath: file,
              warning: msg
            }
          }
        }, config)
      } else {
        await app.evaluate(() => {
          delete globalThis.__pptFakeImportPptx
        })
      }
    },

    async getEngineOpens() {
      return app.evaluate(() => globalThis.__pptEngine?.opens ?? [])
    },

    async getEngineInfo() {
      return app.evaluate(() => {
        const e = globalThis.__pptEngine
        return { fake: e?.fake === true, helperError: e?.helperError ?? null }
      })
    },

    async crashEngine(reopenMs = 0) {
      await app.evaluate((_e, ms) => globalThis.__pptEngine.crash(ms), reopenMs)
    },

    async reopenEngine() {
      await app.evaluate(() => globalThis.__pptEngine.reopenNow())
    },

    async setAppFocus(focused) {
      await app.evaluate(({ BrowserWindow, app: a }, f) => {
        BrowserWindow.prototype.isFocused = () => f
        a.emit(
          f ? 'browser-window-focus' : 'browser-window-blur',
          {},
          BrowserWindow.getAllWindows()[0]
        )
      }, focused)
    },

    async pressClicker(key) {
      return app.evaluate((_e, k) => globalThis.__pptClicker.press(k), key)
    },

    /** The clicker's status as the app computes it now. */
    async getClickerStatus() {
      return app.evaluate(() => globalThis.__pptClicker.status())
    },

    /** A key through the (fake) keyboard hook; false when the hook does not take it. */
    async pressKeyHook(vk) {
      return app.evaluate((_e, k) => globalThis.__pptKeyHook.press(k), vk)
    },

    async installCrashWatcher(logFile) {
      await app.evaluate(({ app: electronApp }, lf) => {
        const nodeFs = process.mainModule?.require?.('node:fs') ?? null
        const write = (entry) => {
          try {
            nodeFs?.appendFileSync(lf, `${JSON.stringify(entry)}\n`)
          } catch {
            // Losing a crash line must never break the app.
          }
        }
        electronApp.on('render-process-gone', (_event, contents, details) => {
          if (details.reason === 'clean-exit' || details.reason === 'killed') return
          let url = ''
          try {
            url = contents?.getURL?.() ?? ''
          } catch {
            // The contents may already be gone.
          }
          write({
            kind: `render-process-gone (${details.reason})`,
            text: `${url} exitCode ${details.exitCode}`
          })
        })
        electronApp.on('child-process-gone', (_event, details) => {
          if (details.reason === 'clean-exit' || details.reason === 'killed') return
          write({
            kind: `child-process-gone (${details.type}, ${details.reason})`,
            text: `exitCode ${details.exitCode}`
          })
        })
      }, logFile)
    }
  }
}
