import { useCallback, useEffect, useRef, useState } from 'react'
import type { HdmiStatus } from '../../../shared/ipc'
import type { Canvas } from '../../../shared/canvas'
import type { DisplayInfo } from '../../../shared/displays'
import type {
  AudioSettings,
  HdmiSettings,
  HeaderButtonId,
  Settings
} from '../../../shared/settings'
import type { NdiSettings, NetStatus, OmtSettings } from '../../../shared/omt'
import { useNdiStatus, useOmtStatus } from '../omt'

export interface OutputSettingsState {
  /** Console header buttons the operator turned off. */
  headerHidden: HeaderButtonId[]
  setHeaderHidden(v: HeaderButtonId[]): void
  hdmi: HdmiSettings | null
  audio: AudioSettings | null
  canvas: Canvas | null
  omt: OmtSettings | null
  ndi: NdiSettings | null
  /** OMT and NDI send only the slide without Fit bars. */
  sendContentOnly: boolean | null
  status: HdmiStatus | null
  displays: DisplayInfo[]
  omtStatus: NetStatus | null
  ndiStatus: NetStatus | null
  /** Read the saved settings and the screens again (main may re-save the HDMI display id). */
  reload(): void
}

/** The saved settings and the screens, as far as they are known. */
type Shown = Partial<Settings & { displays: DisplayInfo[] }>

const NO_HIDDEN: HeaderButtonId[] = []
const NO_DISPLAYS: DisplayInfo[] = []

/**
 * Output settings and live status (HDMI, audio, canvas, OMT, NDI), loaded once for the
 * header indicators and the Output and Network sections of the right panel.
 *
 * A save's answer is never written here: Tauri does not order it against events, so an older answer
 * could replace a newer value and stay. Events bring every change, and they win over a read that was
 * on its way when they came.
 */
export function useOutputSettings(): OutputSettingsState {
  const api = window.api
  const [shown, setShown] = useState<Shown>({})
  const [status, setStatus] = useState<HdmiStatus | null>(null)
  const omtStatus = useOmtStatus()
  const ndiStatus = useNdiStatus()
  // For each read still on its way: what came since it started.
  const reads = useRef(new Set<Shown>())

  const take = useCallback((news: Shown) => {
    reads.current.forEach((since) => Object.assign(since, news))
    setShown((cur) => ({ ...cur, ...news }))
  }, [])

  const read = useCallback(<T>(answer: Promise<T>, values: (a: T) => Shown) => {
    const since: Shown = {}
    reads.current.add(since)
    void answer
      .then((a) => setShown((cur) => ({ ...cur, ...values(a), ...since })))
      .finally(() => reads.current.delete(since))
  }, [])

  const reload = useCallback(() => {
    read(api.getSettings(), (s) => s)
    read(api.listDisplays(), (displays) => ({ displays }))
  }, [api, read])

  useEffect(() => {
    const offs = [
      api.onHdmiStatus(setStatus),
      api.onDisplaysChanged((displays) => take({ displays })),
      api.onAudioSettings((audio) => take({ audio })),
      api.onOutputSettings(({ hdmi, canvas, omt, ndi, sendContentOnly }) =>
        take({ hdmi, canvas, omt, ndi, sendContentOnly })
      )
    ]
    reload()
    // A status pushed before this resolves is newer; keep it.
    api.getHdmiStatus().then((s) => setStatus((cur) => cur ?? s))
    return () => offs.forEach((off) => off())
  }, [api, take, reload])

  const setHeaderHidden = useCallback(
    (headerHidden: HeaderButtonId[]) => {
      take({ headerHidden })
      void api.setHeaderHidden(headerHidden)
    },
    [api, take]
  )

  return {
    headerHidden: shown.headerHidden ?? NO_HIDDEN,
    setHeaderHidden,
    hdmi: shown.hdmi ?? null,
    audio: shown.audio ?? null,
    canvas: shown.canvas ?? null,
    omt: shown.omt ?? null,
    ndi: shown.ndi ?? null,
    sendContentOnly: shown.sendContentOnly ?? null,
    status,
    displays: shown.displays ?? NO_DISPLAYS,
    omtStatus,
    ndiStatus,
    reload
  }
}
