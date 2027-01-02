import { invoke as rawInvoke, transformCallback } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import { inOrder } from '../../src/shared/in-order'
import type { Api, BroadcastMap, DeckEditErrorEvent } from '../../src/shared/ipc'
import type { ProgramState } from '../../src/shared/program'
import type { Settings } from '../../src/shared/settings'
import { ProgramDeltaReceiver, type ProgramWire } from './program-delta'
import {
  DEFAULT_AUDIO,
  DEFAULT_WEB_ACCOUNT_ID
} from '../../src/shared/settings'
import { DEFAULT_CANVAS } from '../../src/shared/canvas'
import { DEFAULT_CLICKER_KEYS } from '../../src/shared/clicker'
import { installZoom } from './zoom'

/** Tauri rejects with a plain string; wrap into an Error so callers can read `err.message` like Electron IPC. */
function invoke<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  return rawInvoke<T>(cmd, args).catch((err: unknown) => {
    throw err instanceof Error ? err : new Error(String(err))
  })
}

function subscribe<K extends keyof BroadcastMap>(
  event: K,
  cb: (payload: BroadcastMap[K]) => void
): () => void {
  let active = true
  let unlisten: (() => void) | null = null
  void listen<BroadcastMap[K]>(event, (e) => {
    if (active) cb(e.payload)
  }).then((fn) => {
    if (!active) fn()
    else unlisten = fn
  })
  return () => {
    active = false
    unlisten?.()
  }
}

function bytesToBase64(bytes: Uint8Array): string {
  let binary = ''
  const chunk = 0x8000
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk))
  }
  return btoa(binary)
}

const electronOnly = (): Promise<never> =>
  Promise.reject(new Error('Only the Electron app uses this.'))

/**
 * The network window's sound tap. Electron's main hands the page a MessagePort (which the preload
 * forwards as `window.postMessage('omt:audio-port', ...)`); here the page makes its own channel
 * and sends each block of planar 48 kHz stereo to Rust as raw bytes.
 */
let omtAudioPort: MessagePort | null = null
function requestOmtAudioPort(): void {
  omtAudioPort?.close()
  const ch = new MessageChannel()
  omtAudioPort = ch.port2
  ch.port2.onmessage = (e: MessageEvent<{ data?: unknown; samples?: unknown }>) => {
    const m = e.data
    if (!(m?.data instanceof Float32Array)) return
    const samples = m.samples
    if (typeof samples !== 'number' || !Number.isInteger(samples) || samples <= 0) return
    if (m.data.length !== samples * 2) return
    const bytes = new Uint8Array(m.data.buffer, m.data.byteOffset, m.data.byteLength)
    void rawInvoke('omt_audio', bytes, { headers: { samples: String(samples) } }).catch(() => {})
  }
  window.postMessage('omt:audio-port', '*', [ch.port1])
}

/**
 * PowerPoint's sound for this window. Electron's main hands each window a MessagePort; here the
 * core streams 10 ms blocks of planar float32 bytes over a Tauri channel and the page forwards them
 * through its own port, so the sound path (`useSlideshowSound`) stays the same.
 *
 * The receiving end is not Tauri's `Channel`: a block this big is fetched by the page, a fetch can
 * fail, and `Channel` then holds every later block for ever.
 */
function requestSlideshowAudioPort(): void {
  const ch = new MessageChannel()
  const push = inOrder((buf: ArrayBuffer) => {
    const data = new Float32Array(buf)
    ch.port2.postMessage({ data, samples: data.length / 2 })
  })
  const id = transformCallback((m: { index: number; message: ArrayBuffer; end?: boolean }) => {
    if (!m.end) return push(m.index, m.message)
    // The core dropped the channel: this window's sink was replaced, so what is still on its way
    // is not wanted.
    const tauri = window as unknown as {
      __TAURI_INTERNALS__: { unregisterCallback(id: number): void }
    }
    tauri.__TAURI_INTERNALS__.unregisterCallback(id)
  })
  window.postMessage('slideshow:audio-port', '*', [ch.port1])
  void rawInvoke('slideshow_audio_subscribe', { onBlock: `__CHANNEL__:${id}` }).catch(() =>
    ch.port2.close()
  )
}

const noop = (): void => undefined
const noopUnsub = (): (() => void) => noop

const defaultSettings = (): Settings => ({
  headerHidden: [],
  hdmi: { enabled: false, displayId: null },
  autoAdvance: false,
  audio: { ...DEFAULT_AUDIO },
  canvas: { ...DEFAULT_CANVAS },
  omt: { enabled: false, name: 'Bridgecast', fps: 30 },
  ndi: { enabled: false, name: 'Bridgecast' },
  sendContentOnly: true,
  pptImportFormat: 'odp',
  pptPlayer: 'powerpoint',
  webChrome: false,
  webAccounts: [],
  webAccount: DEFAULT_WEB_ACCOUNT_ID,
  globalClicker: true,
  clickerKeys: [...DEFAULT_CLICKER_KEYS],
  updates: { skippedVersion: null }
})

/** Electron shows no menu on a right-click; WebView2 would offer Reload, Print and Save as. */
const noBrowserMenu = (e: Event): void => e.preventDefault()

/**
 * WebView2 closes a pop-out's page when the opener calls `window.close()` (dockview docking a
 * panel back) but leaves the native window open. Name each pop-out so the core can close it.
 */
function installPopoutCloseSync(): void {
  const open = window.open.bind(window)
  window.open = ((url?: string | URL, target?: string, features?: string): WindowProxy | null => {
    const u = url ? new URL(String(url), window.location.href) : null
    if (!u || u.pathname !== '/popout.html') return open(url, target, features)
    const id = crypto.randomUUID().replace(/-/g, '').slice(0, 12)
    u.searchParams.set('id', id)
    const w = open(u.toString(), target, features)
    if (w) {
      const timer = window.setInterval(() => {
        // Again each time: the pop-out's own document replaces the first `about:blank` one.
        if (!w.closed) return void w.addEventListener('contextmenu', noBrowserMenu)
        window.clearInterval(timer)
        void invoke('popout_closed', { id })
      }, 150)
    }
    return w
  }) as typeof window.open
}

/**
 * WebView2 gives a page no file paths, so `pathForFile` posts the `File` to the core
 * (`file_paths.rs`), which answers with its path. It must answer at once, so it hands out a token
 * that the calls taking a path swap for the answer.
 */
const pathByToken = new Map<string, Promise<string>>()
const waiting = new Map<number, (path: string) => void>()
let asked = 0

/** The path behind a `pathForFile` token; any other string is a path already. */
const realPath = async (path: string): Promise<string> => (await pathByToken.get(path)) ?? path

/** '' for a `File` that is not on disk, as Electron's `webUtils.getPathForFile` answers. */
function pathForFile(file: File): string {
  const view = (
    window as unknown as {
      chrome?: { webview?: { postMessageWithAdditionalObjects?(m: unknown, o: unknown[]): void } }
    }
  ).chrome?.webview
  const id = ++asked
  try {
    // A JSON string: see `request_id` in `file_paths.rs`.
    view!.postMessageWithAdditionalObjects!(JSON.stringify(`bc-file:${id}`), [file])
  } catch {
    return ''
  }
  const token = `bcpath:${id}`
  pathByToken.set(
    token,
    new Promise((resolve) => {
      waiting.set(id, resolve)
      // No answer must not leave an import busy for ever.
      window.setTimeout(() => resolve(''), 5000)
    })
  )
  return token
}

function installFilePaths(): void {
  ;(window as unknown as { __bcFilePath: (id: number, path: string) => void }).__bcFilePath = (
    id,
    path
  ) => {
    waiting.get(id)?.(path)
    waiting.delete(id)
  }
  // Tauri's IPC also receives each request and reports that it is not a command.
  const report = console.error.bind(console)
  console.error = (...args: unknown[]) => {
    if (!String(args[0]).includes('string "bc-file:')) report(...args)
  }
}

export function installTauriApi(): void {
  installPopoutCloseSync()
  // Not captured: the app's own right-click menus run first.
  window.addEventListener('contextmenu', noBrowserMenu)
  installFilePaths()
  if (!/^#\/(output|prepare)/.test(window.location.hash)) installZoom()
  // Prepare window: WebView2's `window.close()` closes the JS page but leaves the native window,
  // and navigation/reload must drop any Interact switch owned by this Prepare window (AC-033.48).
  if (window.location.hash.startsWith('#/prepare')) {
    const release = (): void => {
      void rawInvoke('web_prepare_closing').catch(noop)
    }
    window.addEventListener('beforeunload', release)
    window.addEventListener('pagehide', release)
    window.close = () => {
      void rawInvoke('web_close_prepare').catch(noop)
    }
  }
  // WebView2 on http://tauri.localhost returns privacy-redacted audiooutput entries with
  // deviceId === '' before mic permission; '' collides with the picker's "Default" / "Same as
  // output device" option. Filter those placeholders out without altering Electron.
  if (typeof navigator !== 'undefined' && navigator.mediaDevices?.enumerateDevices) {
    const origEnumerate = navigator.mediaDevices.enumerateDevices.bind(navigator.mediaDevices)
    navigator.mediaDevices.enumerateDevices = async () =>
      (await origEnumerate()).filter((d) => !(d.kind === 'audiooutput' && d.deviceId === ''))
  }

  // Per-window delta receiver for `program:state`; resyncs via `program_get` on late join or gap.
  const programReceiver = new ProgramDeltaReceiver()
  const programListeners = new Set<(state: ProgramState) => void>()
  let programListening = false
  let resyncInFlight: Promise<void> | null = null

  const fetchSession = async (): Promise<{ eventId: string | null; state: ProgramState }> => {
    const raw = await invoke<{ eventId: string | null; state: ProgramState; version?: number }>(
      'program_get'
    )
    programReceiver.applySession(raw.state, raw.version)
    return { eventId: raw.eventId, state: raw.state }
  }

  const triggerProgramResync = (): void => {
    if (resyncInFlight) return
    resyncInFlight = fetchSession()
      .then((session) => {
        const cur = programReceiver.current().state ?? session.state
        for (const listener of programListeners) listener(cur)
      })
      .catch(noop)
      .finally(() => {
        resyncInFlight = null
      })
  }

  const onProgramState = (cb: (state: ProgramState) => void): (() => void) => {
    programListeners.add(cb)
    if (!programListening) {
      programListening = true
      void listen<ProgramWire>('program:state', (e) => {
        const res = programReceiver.applyWire(e.payload)
        if (res.kind === 'ok') {
          for (const listener of programListeners) listener(res.state)
        } else if (res.kind === 'resync') {
          triggerProgramResync()
        }
      })
    }
    return () => {
      programListeners.delete(cb)
    }
  }

  const api: Api = {
    // Core event / library / program state backed by the Rust core
    listEvents: () => invoke('events_list'),
    createEvent: (name, options) => invoke('events_create', { name, options: options ?? null }),
    selectEvent: (eventId) => invoke('events_select', { eventId }),
    eventSummaries: () => invoke('events_summaries'),
    setEventArchived: (eventId, archived) => invoke('events_set_archived', { eventId, archived }),
    deleteEvent: (eventId) => invoke('events_delete', { eventId }),
    listDecks: (eventId) => invoke('decks_list', { eventId }),
    dispatch: (action) => invoke('program_dispatch', { action }),
    getSession: fetchSession,
    onProgramState,

    // Output & settings
    getSettings: () => invoke<Settings>('settings_get').catch(() => defaultSettings()),
    getAppVersion: () => invoke<string>('app_version').catch(() => '0.1.0-tauri'),
    listDisplays: () => invoke('displays_list'),
    onDisplaysChanged: (cb) => subscribe('displays:changed', cb),
    setHdmi: (hdmi) => invoke('hdmi_set', { hdmi }),
    getHdmiStatus: () => invoke('hdmi_get_status'),
    onHdmiStatus: (cb) => subscribe('hdmi:status', cb),
    setAudio: (audio) => invoke('audio_set', { audio }),
    patchAudio: (patch) => invoke('audio_patch', { patch }),
    onAudioSettings: (cb) => subscribe('audio:settings', cb),
    onOutputSettings: (cb) => subscribe('output:settings', cb),
    onOutputRepaint: (cb) => subscribe('output:repaint', cb),
    outputReady: () => {
      void invoke('output_ready').catch(noop)
    },
    outputSettled: (deckId) => {
      void invoke('output_settled', { deckId }).catch(noop)
    },

    // OMT / NDI settings & status
    setOmt: (omt) => invoke('omt_set', { omt }),
    getOmtStatus: () => invoke('omt_get_status'),
    onOmtStatus: (cb) => subscribe('omt:status', cb),
    setNdi: (ndi) => invoke('ndi_set', { ndi }),
    getNdiStatus: () => invoke('ndi_get_status'),
    onNdiStatus: (cb) => subscribe('ndi:status', cb),
    setNetworkFps: (fps) => invoke('network_set_fps', { fps }),
    setNetworkContentOnly: (on) => invoke('network_set_content_only', { on }),
    requestOmtAudioPort,
    reportOmtWarning: (warning) => {
      void invoke('omt_warning', { warning }).catch(noop)
    },

    // Library mutations, sections, KV, rendered PDF/image import
    stagePage: (batch, png) => invoke('decks_stage_page', { batch, png: bytesToBase64(png) }),
    addRendered: async (eventId, payload) =>
      invoke('decks_add_rendered', {
        eventId,
        payload: {
          ...payload,
          sourcePath: payload.sourcePath && (await realPath(payload.sourcePath)),
          pages: payload.pages.map(bytesToBase64)
        }
      }),
    reorderDecks: (eventId, items) => invoke('decks_reorder', { eventId, items }),
    addSection: (eventId, at) => invoke('sections_add', { eventId, at }),
    renameSection: (eventId, sectionId, name) =>
      invoke('sections_rename', { eventId, sectionId, name }),
    removeSection: (eventId, sectionId) => invoke('sections_remove', { eventId, sectionId }),
    reorderSlides: (deckId, order) => invoke('slides_reorder', { deckId, order }),
    removeDeck: (eventId, deckId) => invoke('decks_remove', { eventId, deckId }),
    orphanDecks: () => invoke('decks_orphans'),
    restoreDeck: (deckId, eventId) => invoke('decks_restore', { deckId, eventId }),
    renameDeck: (eventId, deckId, name) => invoke('decks_rename', { eventId, deckId, name }),
    setDeckFit: (eventId, deckId, fit) => invoke('decks_set_fit', { eventId, deckId, fit }),
    setDeckAudio: (eventId, deckId, audio) => invoke('decks_set_audio', { eventId, deckId, audio }),
    setDeckPlayback: (eventId, deckId, playback) =>
      invoke('deck_set_playback', { eventId, deckId, playback }),
    setEventCanvas: (eventId, canvas) => invoke('events_set_canvas', { eventId, canvas }),
    setDefaultCanvas: (canvas) => invoke('canvas_set_default', { canvas }),
    setImportFormat: (format) => invoke('import_set_format', { format }),
    setPptPlayer: (player) => invoke('ppt_player_set', { player }),
    restartApp: () => invoke('app_restart'),
    setHeaderHidden: (hidden) => invoke('header_set_hidden', { hidden }),
    setKv: async (eventId, path) => invoke('kv_set', { eventId, path: await realPath(path) }),
    clearKv: (eventId) => invoke('kv_clear', { eventId }),
    onImportProgress: (cb) => subscribe('import:progress', cb),

    // Clicker settings
    clickerStatus: () => invoke('clicker_status'),
    setClicker: (on) => invoke('clicker_set', { on }),
    setClickerKeys: (keys) => invoke('clicker_set_keys', { keys }),
    onClickerStatus: (cb) => subscribe('clicker:status', cb),

    // Web decks: the operator rules and the page helper (web-bridge.exe) run in the core (web/).
    addWebDeck: (eventId, url, name, profile) =>
      invoke('web_add', { eventId, url, name: name ?? null, profile: profile ?? null }),
    setWebUrl: (deckId, url, profile) =>
      invoke('web_set_url', { deckId, url, profile: profile ?? null }),
    reloadWeb: (deckId) => invoke('web_reload', { deckId }),
    navWeb: (deckId, dir) => invoke('web_nav', { deckId, dir }),
    stopWeb: (deckId) => invoke('web_stop', { deckId }),
    homeWeb: (deckId) => invoke('web_home', { deckId }),
    setWebZoom: (deckId, zoom) => invoke('web_set_zoom', { deckId, zoom }),
    webNavStates: () => invoke('web_nav_states'),
    onWebNavState: (cb) => subscribe('web:navState', cb),
    webInput: (deckId, input) => invoke('web_input', { deckId, input }),
    setWebInteract: (deckId, on) => invoke('web_set_interact', { deckId, on }),
    webSourceId: (deckId) => invoke('web_source_id', { deckId }),
    webFrame: (deckId) => invoke('web_frame', { deckId }),
    webEnded: electronOnly,
    webHeld: (deckId) => invoke('web_held', { deckId }),
    openPrepare: (deckId) => invoke('web_open_prepare', { deckId }),
    signOutWeb: () => invoke('web_sign_out'),
    setWebAccount: (accountId) => invoke('web_account_set', { accountId }),
    renameWebAccount: (accountId, name) => invoke('web_account_rename', { accountId, name }),
    openWebAccountLogin: (accountId) => invoke('web_account_open_login', { accountId }),
    closeWebAccountLogin: () => invoke('web_account_close_login'),
    webAccountUsed: (accountId) => invoke('web_account_used', { accountId }),
    onWebLoginEnded: (cb) => subscribe('web:loginEnded', cb),
    signOutWebAccount: (accountId) => invoke('web_account_sign_out', { accountId }),
    removeWebAccount: (accountId) => invoke('web_account_remove', { accountId }),
    webChromeStatus: async () => ({
      enabled: false,
      available: false,
      signedIn: false,
      signingIn: false,
      note: null,
      browserPath: null
    }),
    setWebChrome: async () => ({
      enabled: false,
      available: false,
      signedIn: false,
      signingIn: false,
      note: null,
      browserPath: null
    }),
    signInGoogle: async () => ({
      enabled: false,
      available: false,
      signedIn: false,
      signingIn: false,
      note: null,
      browserPath: null
    }),
    onWebChromeStatus: noopUnsub,
    webStatuses: () => invoke('web_statuses'),
    onWebStatus: (cb) => subscribe('web:status', cb),
    webOutputs: () => invoke('web_outputs'),
    onWebOutputs: (cb) => subscribe('web:outputs', cb),
    webCaptureFailed: (deckId, failed) => invoke('web_capture_failed', { deckId, failed }),
    webCaptureWarnings: () => invoke('web_capture_warnings'),
    onWebCaptureWarnings: (cb) => subscribe('web:captureWarnings', cb),

    // Native PowerPoint slideshow and editor
    slideshowSourceId: electronOnly,
    slideshowCrop: async () => null,
    requestSlideshowAudioPort,
    slideshowNote: () => invoke('slideshow_note'),
    onSlideshowNote: (cb) => subscribe('slideshow:note', cb),
    slideshowAudioRoute: () => invoke('slideshow_audio_route'),
    onSlideshowAudioRoute: (cb) => subscribe('slideshow:audioRoute', cb),
    slideshowStatus: () => invoke('slideshow_status'),
    onSlideshowStatus: (cb) => subscribe('slideshow:status', cb),
    importDecks: async (eventId, files) =>
      invoke('decks_import', {
        eventId,
        files: await Promise.all(
          files.map(async (f) => ({ ...f, path: await realPath(f.path) }))
        )
      }),
    convertPptx: async () => {
      throw new Error('macOS convertPptx is not supported on Windows')
    },
    addMedia: async (eventId, payload) =>
      invoke('decks_add_media', {
        eventId,
        payload: {
          ...payload,
          path: await realPath(payload.path),
          poster: bytesToBase64(payload.poster)
        }
      }),
    // Edit in PowerPoint: the LibreOffice confirmation is Linux only, so `confirmed` is not sent.
    editDeck: (deckId) => invoke('deck_edit', { deckId }),
    editDeckDone: (deckId) => invoke('deck_edit_done', { deckId }),
    applyDeckNow: (deckId) => invoke('deck_apply_now', { deckId }),
    revertDeck: (deckId) => invoke('deck_revert', { deckId }),
    isDeckEdited: (deckId) => invoke('deck_is_edited', { deckId }),
    onDeckPending: (cb) => subscribe('deck:pending', cb),
    // Also says that the app has just recovered from a crash, in the same notice area.
    onDeckEditError: (cb) => {
      void invoke<DeckEditErrorEvent | null>('recovery_notice')
        .then((notice) => notice && cb(notice))
        .catch(noop)
      return subscribe('deck:editError', cb)
    },

    // Updater
    getUpdateStatus: () => invoke('update_status'),
    checkForUpdate: () => invoke('update_check'),
    downloadUpdate: () => invoke('update_download'),
    installUpdate: () => invoke('update_install'),
    skipUpdate: () => invoke('update_skip'),
    onUpdateStatus: (cb) => subscribe('update:status', cb),

    // Closing the console on air
    onCloseRequested: (cb) => subscribe('app:closeRequested', cb),
    answerClose: (answer) => invoke('close_answer', { answer }),
    pathForFile
  }

  ;(window as unknown as { api: Api }).api = api
}
