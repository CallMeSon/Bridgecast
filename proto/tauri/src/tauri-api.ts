import { invoke } from '@tauri-apps/api/core'
import { listen } from '@tauri-apps/api/event'
import type { Api, BroadcastMap } from '../../../src/shared/ipc'
import type { Settings } from '../../../src/shared/settings'
import { DEFAULT_AUDIO } from '../../../src/shared/settings'
import { DEFAULT_CANVAS } from '../../../src/shared/canvas'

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

const noop = (): void => undefined
const noopUnsub = (): (() => void) => noop

const defaultSettings = (): Settings => ({
  hdmi: { enabled: false, displayId: null },
  audio: { ...DEFAULT_AUDIO },
  omt: { enabled: false, name: 'Bridgecast', fps: 30, contentOnly: false },
  ndi: { enabled: false, name: 'Bridgecast' },
  canvas: { ...DEFAULT_CANVAS },
  importFormat: 'pptx',
  headerHidden: [],
  webChrome: false,
  clicker: { enabled: false, keys: ['next', 'prev'] }
})

export function installTauriApi(): void {
  const api: Api = {
    // Core event / library / program state backed by the Rust core (program-rs)
    listEvents: () => invoke('events_list'),
    createEvent: (name) => invoke('events_create', { name }),
    selectEvent: (eventId) => invoke('events_select', { eventId }),
    eventSummaries: () => invoke('events_summaries'),
    setEventArchived: async (eventId) => {
      const evs = await api.listEvents()
      const found = evs.find((e) => e.id === eventId)
      if (!found) throw new Error('Event not found')
      return found
    },
    deleteEvent: async () => undefined,
    listDecks: (eventId) => invoke('decks_list', { eventId }),
    dispatch: (action) => invoke('program_dispatch', { action }),
    getSession: () => invoke('program_get'),
    onProgramState: (cb) => subscribe('program:state', cb),

    // Output & settings
    getSettings: () => invoke<Settings>('settings_get').catch(() => defaultSettings()),
    getAppVersion: () => invoke<string>('app_version').catch(() => '0.1.0-proto'),
    listDisplays: () => invoke('displays_list'),
    onDisplaysChanged: noopUnsub,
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

    // OMT output backed by Rust libloading (libomt.dll + libvmx.dll)
    setOmt: (omt) => invoke('omt_set', { omt }),
    getOmtStatus: () => invoke('omt_get_status'),
    onOmtStatus: (cb) => subscribe('omt:status', cb),

    // NDI stubbed in prototype (OMT proves native DLL loading & frame pipeline)
    setNdi: async () => ({ state: 'off', connections: 0, address: null }),
    getNdiStatus: async () => ({ state: 'off', connections: 0, address: null }),
    onNdiStatus: noopUnsub,
    setNetworkFps: async () => undefined,
    setNetworkContentOnly: async () => undefined,
    requestOmtAudioPort: noop,
    reportOmtWarning: noop,

    // Web decks (direct WebView2 iframe in prototype)
    addWebDeck: async () => {
      throw new Error('Adding web decks is out of scope for the prototype')
    },
    setWebUrl: async () => undefined,
    reloadWeb: async () => undefined,
    navWeb: async () => undefined,
    stopWeb: async () => undefined,
    homeWeb: async () => undefined,
    setWebZoom: async () => undefined,
    webNavStates: async () => [],
    onWebNavState: noopUnsub,
    webInput: async () => undefined,
    setWebInteract: async () => undefined,
    webSourceId: (deckId) => invoke('web_source_id', { deckId }),
    webFrame: async () => undefined,
    webEnded: async () => undefined,
    webHeld: async () => undefined,
    openPrepare: async () => undefined,
    signOutWeb: async () => undefined,
    webChromeStatus: async () => ({ enabled: false, available: false, signedIn: false, signingIn: false }),
    setWebChrome: async () => ({ enabled: false, available: false, signedIn: false, signingIn: false }),
    signInGoogle: async () => ({ enabled: false, available: false, signedIn: false, signingIn: false }),
    onWebChromeStatus: noopUnsub,
    webStatuses: () => invoke('web_statuses'),
    onWebStatus: (cb) => subscribe('web:status', cb),
    webOutputs: async () => ({ hdmi: true, omt: false }),
    onWebOutputs: noopUnsub,
    webCaptureFailed: async () => undefined,
    webCaptureWarnings: async () => [],
    onWebCaptureWarnings: noopUnsub,

    // Native PowerPoint slideshow via existing ppt-bridge.exe unchanged
    slideshowSourceId: (deckId) => invoke('slideshow_source_id', { deckId }),
    slideshowCrop: async () => null,
    requestSlideshowAudioPort: noop,
    slideshowNote: async () => null,
    onSlideshowNote: noopUnsub,
    slideshowAudioRoute: async () => 'device',
    onSlideshowAudioRoute: noopUnsub,
    slideshowStatus: () => invoke('slideshow_status'),
    onSlideshowStatus: (cb) => subscribe('slideshow:status', cb),

    // Stubbed library mutations / editor / clicker / updater (out of prototype scope)
    importDecks: async () => undefined,
    addRendered: async () => {
      throw new Error('Import is out of scope for the prototype')
    },
    stagePage: async () => '',
    convertPptx: async () => {
      throw new Error('macOS convertPptx is out of scope for the prototype')
    },
    addMedia: async () => {
      throw new Error('Import is out of scope for the prototype')
    },
    reorderDecks: async () => undefined,
    addSection: async () => {
      throw new Error('Sections editing is out of scope for the prototype')
    },
    renameSection: async () => {
      throw new Error('Sections editing is out of scope for the prototype')
    },
    removeSection: async () => {
      throw new Error('Sections editing is out of scope for the prototype')
    },
    reorderSlides: async () => undefined,
    removeDeck: async () => undefined,
    orphanDecks: async () => [],
    restoreDeck: async () => false,
    renameDeck: async () => {
      throw new Error('Rename is out of scope for the prototype')
    },
    setDeckFit: async () => {
      throw new Error('Deck fit edit is out of scope for the prototype')
    },
    setDeckAudio: async () => {
      throw new Error('Deck audio edit is out of scope for the prototype')
    },
    setEventCanvas: async () => undefined,
    setDefaultCanvas: async () => undefined,
    setImportFormat: async () => undefined,
    setHeaderHidden: async () => undefined,
    setKv: async () => undefined,
    clearKv: async () => undefined,
    onImportProgress: noopUnsub,
    clickerStatus: async () => ({
      enabled: false,
      active: false,
      keys: ['next', 'prev'],
      error: null
    }),
    setClicker: async () => ({
      enabled: false,
      active: false,
      keys: ['next', 'prev'],
      error: null
    }),
    setClickerKeys: async () => ({
      enabled: false,
      active: false,
      keys: ['next', 'prev'],
      error: null
    }),
    onClickerStatus: noopUnsub,
    editDeck: async () => undefined,
    editDeckDone: async () => undefined,
    applyDeckNow: async () => undefined,
    revertDeck: async () => undefined,
    isDeckEdited: async () => false,
    setDeckPlayback: async () => {
      throw new Error('Playback edit is out of scope for the prototype')
    },
    onDeckPending: noopUnsub,
    onDeckEditError: noopUnsub,
    getUpdateStatus: async () => ({ kind: 'unsupported' }),
    checkForUpdate: async () => ({ kind: 'unsupported' }),
    downloadUpdate: async () => ({ kind: 'unsupported' }),
    installUpdate: async () => false,
    skipUpdate: async () => ({ kind: 'unsupported' }),
    onUpdateStatus: noopUnsub,
    pathForFile: (file) => file.name
  }

  ;(window as unknown as { api: Api }).api = api
}
