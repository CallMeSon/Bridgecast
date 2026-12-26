import { BrowserWindow, MessageChannelMain, screen, type MessagePortMain } from 'electron'
import { join } from 'path'
import { Worker } from 'worker_threads'
import { Broadcast, OMT_AUDIO_PORT, Send } from '../shared/ipc'
import type { NetStatus } from '../shared/omt'
import type { ContentRect } from '../shared/canvas'
import { libomtDir } from './omt/lib-dir'
import { AudioPortFeed } from './omt/audio-port'
import {
  NetController,
  RESTART_DELAY_MS,
  STOP_WAIT_MS,
  type NetId,
  type NetSettings,
  type OmtDeps,
  type OmtWindowLike,
  type WindowHandlers,
  type WorkerLike
} from './omt/output'
// Importing the worker path is what makes electron-vite emit out/main/worker-*.js.
import { omtWorkerPath } from './omt/worker-path'
import { loadRenderer } from './renderer-load'
import { quietWindowOptions } from './quiet-e2e'

export type { OmtDebug } from './omt/output'

/** Offscreen window rendering `#/output?role=omt`; its frames go to the network worker (OMT and NDI share it). */
function createOmtWindow(
  h: WindowHandlers,
  size: { width: number; height: number },
  fps: number
): OmtWindowLike {
  const win = new BrowserWindow(
    quietWindowOptions(
      {
        show: false,
        width: size.width,
        height: size.height,
        useContentSize: true,
        // The screen's work area would otherwise clamp the frames (seen in the spike).
        enableLargerThanScreen: true,
        frame: false,
        skipTaskbar: true,
        focusable: false,
        backgroundColor: '#000000',
        title: 'Bridgecast OMT',
        webPreferences: {
          preload: join(__dirname, '../preload/index.js'),
          contextIsolation: true,
          nodeIntegration: false,
          sandbox: false,
          offscreen: { deviceScaleFactor: 1 },
          backgroundThrottling: false,
          spellcheck: false,
          // Never zoomed with the console.
          zoomMode: 'isolated'
        }
      },
      () => screen.getAllDisplays().map((d) => d.bounds)
    )
  )
  win.setContentSize(size.width, size.height)
  const wc = win.webContents
  wc.setFrameRate(fps)
  // Only this window's own renderer can make it ready (webContents.ipc).
  wc.ipc.on(Send.outputReady, () => h.onReady())
  wc.on('paint', (_e, _dirty, image) => {
    const { width, height } = image.getSize()
    // Copied only when it is sent, and only the part that is sent.
    h.onPaint(width, height, (r) => {
      const whole = r.width === width && r.height === height
      const b = (whole ? image : image.crop(r)).toBitmap()
      return b.byteOffset === 0 && b.byteLength === b.buffer.byteLength
        ? (b.buffer as ArrayBuffer)
        : (b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
    })
  })
  win.on('close', (e) => {
    if (!win.isDestroyed()) e.preventDefault()
  })
  win.on('page-title-updated', (e) => e.preventDefault())
  wc.on('render-process-gone', (_e, details) => {
    console.error(`[net] renderer stopped (${details.reason})`)
    h.onGone()
  })
  // Output only: no keyboard/mouse input, no navigation, no popups.
  wc.on('before-input-event', (e) => e.preventDefault())
  wc.on('will-navigate', (e) => e.preventDefault())
  wc.setWindowOpenHandler(() => ({ action: 'deny' }))

  // Program sound: every request (and the first load) builds a fresh channel.
  const feed = new AudioPortFeed(
    () => new MessageChannelMain(),
    (port1) => {
      if (!win.isDestroyed()) wc.postMessage(OMT_AUDIO_PORT, null, [port1 as MessagePortMain])
    },
    h.onAudio
  )
  wc.ipc.on(Send.omtAudioPortRequest, () => feed.request())
  wc.ipc.on(Send.omtAudioWarning, (_e, w: unknown) => h.onWarning(w))
  wc.once('did-finish-load', () => feed.request())

  void loadRenderer(win, '/output?role=omt')

  return {
    resize: (w, hh) => {
      if (!win.isDestroyed()) win.setContentSize(w, hh)
    },
    setFrameRate: (n) => {
      if (!win.isDestroyed()) wc.setFrameRate(n)
    },
    invalidate: () => {
      if (!win.isDestroyed()) wc.invalidate()
    },
    repaint: () => {
      if (!win.isDestroyed()) wc.send(Broadcast.outputRepaint)
    },
    webContentsId: wc.id,
    destroy: () => {
      feed.close()
      if (!win.isDestroyed()) win.destroy()
    }
  }
}

/**
 * The network output: one offscreen renderer → one worker thread → every enabled
 * target (libomt and/or the NDI runtime). See omt/output.ts.
 */
export class NetOutput extends NetController {
  constructor(
    settings: NetSettings,
    canvas: () => { width: number; height: number },
    onStatus: (id: NetId, s: NetStatus) => void,
    opts: { fake?: boolean; fakeNdi?: boolean | 'missing'; debug?: boolean } = {},
    sendRect?: () => ContentRect
  ) {
    const deps: OmtDeps = {
      createWorker: (): WorkerLike =>
        new Worker(omtWorkerPath, {
          workerData: {
            libDir: libomtDir(),
            fake: opts.fake === true,
            fakeNdi: opts.fakeNdi ?? false
          }
        }) as unknown as WorkerLike,
      createWindow: createOmtWindow,
      setTimer: (fn, ms) => setTimeout(fn, ms),
      clearTimer: (t) => clearTimeout(t as ReturnType<typeof setTimeout>),
      now: () => Date.now(),
      restartDelayMs: RESTART_DELAY_MS,
      stopWaitMs: STOP_WAIT_MS
    }
    super(settings, canvas, onStatus, deps, opts.debug === true, sendRect ?? null)
  }
}
