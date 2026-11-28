import { useEffect, useRef, useState } from 'react'
import type { DeckAudio } from '../../../shared/audio-levels'
import { useDebouncedSave } from './useDebouncedSave'

type Send = (audio: DeckAudio) => Promise<unknown> | void

/**
 * The editable copy of a deck's saved sound, shared by every control that sets it. A change
 * shows at once and is sent 150 ms after the last one (unmounting flushes). A change made
 * elsewhere is followed, so one control never saves another's old level back.
 * `send` is captured when the change is made, so it keeps the deck it was made on.
 */
export function useDeckAudioDraft(
  saved: DeckAudio
): [DeckAudio, (next: DeckAudio, send: Send) => void] {
  const [audio, setAudio] = useState<DeckAudio>(saved)
  // Saves still on their way: their answers must not pull the slider back.
  const inFlight = useRef(0)
  const { schedule, pending } = useDebouncedSave<{ audio: DeckAudio; send: Send }>(async (v) => {
    inFlight.current++
    try {
      await v.send(v.audio)
    } finally {
      inFlight.current--
    }
  })

  // Follow the saved level, unless the operator is mid-change.
  useEffect(() => {
    if (pending() || inFlight.current > 0) return
    setAudio({ volume: saved.volume, muted: saved.muted })
  }, [saved.volume, saved.muted, pending])

  const change = (next: DeckAudio, send: Send): void => {
    setAudio(next)
    schedule({ audio: next, send })
  }

  return [audio, change]
}
