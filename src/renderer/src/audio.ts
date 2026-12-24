import { useEffect, useState } from 'react'

/**
 * The sink for a saved audio output. `''` is the default device for
 * `HTMLMediaElement.setSinkId`. A saved device that is no longer connected
 * falls back to the default and is reported `missing`, so the UI can say so.
 */
export function pickSink(
  saved: string | null,
  devices: { deviceId: string }[]
): { sinkId: string; missing: boolean } {
  if (saved === null) return { sinkId: '', missing: false }
  return devices.some((d) => d.deviceId === saved)
    ? { sinkId: saved, missing: false }
    : { sinkId: '', missing: true }
}

/**
 * The sink of the operator window. When it plays because no output window does (`auto`), it is
 * the output and uses the output device. As Monitor it uses its own device, or the output device
 * when it has none or that one is not connected.
 */
export function monitorSinkId(
  audio: { deviceId: string | null; monitorDeviceId: string | null },
  auto: boolean,
  devices: { deviceId: string }[]
): string {
  const own = pickSink(audio.monitorDeviceId, devices).sinkId
  return !auto && own ? own : pickSink(audio.deviceId, devices).sinkId
}

/** How long the output waits for its audio setup before it shows slides anyway. */
export const AUDIO_SETUP_MS = 1500

/**
 * Whether the output may render slides. Audio setup must never block them: the
 * gate opens once the settings (and, for a saved device, the device list) are
 * known, or at the latest when `timedOut`.
 */
export function outputGateOpen(
  audio: { deviceId: string | null } | null,
  outputs: unknown[] | null,
  timedOut: boolean
): boolean {
  if (timedOut) return true
  if (audio === null) return false
  return audio.deviceId === null || outputs !== null
}

interface AudioOutput {
  deviceId: string
  label: string
  /** This device is the PC's default output. */
  isDefault?: boolean
}

/**
 * Whether `sinkId` plays on the PC's default device. Chromium names the virtual default entry
 * "Default - <device>"; `audioOutputs` marks that device.
 */
export function sinkIsDefault(
  sinkId: string,
  devices: { deviceId: string; isDefault?: boolean }[]
): boolean {
  return sinkId === '' || devices.some((d) => d.deviceId === sinkId && d.isDefault === true)
}

/**
 * True when a web page's boost above 100% is heard nowhere: the page plays itself on the default
 * device, and no copy for the network or another device carries the rest.
 */
export function pageBoostBlocked(
  webPageSounds: boolean,
  audio: { route: string; deviceId: string | null } | null,
  devices: { deviceId: string; isDefault?: boolean }[]
): boolean {
  if (!webPageSounds || audio?.route !== 'local') return false
  return sinkIsDefault(pickSink(audio.deviceId, devices).sinkId, devices)
}

/** The picker's name for the system default output; `platform` is `navigator.platform`. */
export function defaultDeviceLabel(platform: string): string {
  return platform.startsWith('Win') ? 'Default (Windows)' : 'Default (system)'
}

/** Audio outputs for the device picker; null until the first listing arrives. */
export function useAudioOutputs(): AudioOutput[] | null {
  // No media API at all: an empty list, never an error.
  const [outputs, setOutputs] = useState<AudioOutput[] | null>(() =>
    navigator.mediaDevices ? null : []
  )
  useEffect(() => {
    const md: MediaDevices | undefined = navigator.mediaDevices
    if (!md) return
    let alive = true
    const refresh = (): void => {
      md.enumerateDevices()
        .then((all) => {
          if (alive) setOutputs(audioOutputs(all))
        })
        .catch((e: unknown) => {
          console.warn('[audio] could not list audio devices:', e)
          if (alive) setOutputs([])
        })
    }
    refresh()
    md.addEventListener('devicechange', refresh)
    return () => {
      alive = false
      md.removeEventListener('devicechange', refresh)
    }
  }, [])
  return outputs
}

/**
 * The real audio outputs of an `enumerateDevices` listing. Chromium adds the
 * virtual 'default' and 'communications' entries on Windows; they are the same
 * devices as the real ones, so they are left out (the default option covers them).
 * `pptshare_lo` is the private LibreOffice capture sink on Linux: never an output to pick.
 */
export function audioOutputs(all: MediaDeviceInfo[]): AudioOutput[] {
  const def = all.find((d) => d.kind === 'audiooutput' && d.deviceId === 'default')?.label ?? ''
  return all
    .filter(
      (d) =>
        d.kind === 'audiooutput' &&
        d.deviceId !== 'default' &&
        d.deviceId !== 'communications' &&
        !d.label.toLowerCase().includes('pptshare_lo')
    )
    .map((d) => ({
      deviceId: d.deviceId,
      label: d.label,
      ...(d.label && def.endsWith(d.label) ? { isDefault: true } : {})
    }))
}
