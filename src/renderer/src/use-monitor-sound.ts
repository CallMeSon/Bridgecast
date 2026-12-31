import { useEffect, useState } from 'react'
import { boostOnly, pptOwnsSound, pptSoundsItself } from '../../shared/audio-levels'
import { useEngine } from './slideshow'
import { operatorPlays } from '../../shared/omt'
import { webPagePlaysItself, type ProgramState } from '../../shared/program'
import { DEFAULT_AUDIO, type AudioSettings } from '../../shared/settings'
import { outputGain } from './model'
import { OutputAudio } from './output-audio'
import { monitorSinkId, pageBoostBlocked, sinkIsDefault, useAudioOutputs } from './audio'
import { useSlideshowSound } from './slideshow-sound'
import pcmModuleUrl from './pcm-source.worklet.ts?worker&url'
import limiterModuleUrl from './limiter.worklet.ts?worker&url'

/** The operator window's sound: its own gain stage, the level meter's source. */
export interface MonitorSound {
  out: OutputAudio
  /** This window plays the Program sound on the speakers (automatic or Monitor). */
  local: boolean
  /** It does so because no output window plays it. */
  auto: boolean
  /** A web deck's boost above 100% is heard nowhere with these settings. */
  webBoostBlocked: boolean
}

/**
 * The operator window as a sound source. It always receives the Program sound (video, web page,
 * PowerPoint) so the meter has a signal; `operatorPlays` decides whether it also reaches the
 * speakers: only when no output window plays it, or when the operator turned Monitor on.
 * Same gain (deck x master x mute) as the output windows; the device is `monitorSinkId`.
 */
export function useMonitorSound(
  program: ProgramState,
  audio: AudioSettings | null,
  hdmiShowing: boolean | null,
  networkRunning: boolean
): MonitorSound {
  const [out] = useState(() => new OutputAudio(undefined, { pcmModuleUrl, limiterModuleUrl }))
  useEffect(() => () => out.close(), [out])
  // e2e only (hash has e2e=1): lets a test read the gain the sound path was given.
  useEffect(() => {
    if (new URLSearchParams(window.location.hash.split('?')[1] ?? '').get('e2e') !== '1') return
    ;(window as unknown as { __monitorLevel?: () => number }).__monitorLevel = () => out.level
  }, [out])
  useSlideshowSound(out)

  // Silent until the settings and the HDMI state are known, so nothing starts doubled.
  const known = audio !== null && hdmiShowing !== null
  const plan = operatorPlays(!!hdmiShowing, networkRunning, !!audio?.monitor)
  // PowerPoint plays its own deck on this PC: no Monitor or stand-in copy here. The meter stays.
  const ppt = pptOwnsSound(program.shown?.playback, navigator.platform)
  const engine = useEngine()
  const pptHere = pptSoundsItself(program.shown?.playback, navigator.platform, engine)
  const outputs = useAudioOutputs()
  const auto = known && plan.auto
  const sink = monitorSinkId(audio ?? DEFAULT_AUDIO, auto, outputs ?? [])
  // A WebView2 page plays by itself on the default device; a copy for another device stays.
  const pageHere = webPagePlaysItself(program) && sinkIsDefault(sink, outputs ?? [])
  const local = known && plan.local && !pptHere && !pageHere
  useEffect(() => {
    out.setPlan({ local, tap: false }, null).catch(() => undefined)
  }, [out, local])

  const level = ppt ? 1 : outputGain(program, audio)
  const gain = webPagePlaysItself(program) ? boostOnly(level) : level
  useEffect(() => out.setGain(gain), [out, gain])
  useEffect(() => {
    out.setSink(sink).catch((e: unknown) => console.warn('[audio] audio device failed:', e))
  }, [out, sink])

  const webBoostBlocked = pageBoostBlocked(program.webPageSounds, audio, outputs ?? [])
  return { out, local, auto, webBoostBlocked }
}
