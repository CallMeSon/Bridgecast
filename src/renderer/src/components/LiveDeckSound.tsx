import { useId, useState } from 'react'
import { SpeakerLowIcon, SpeakerSlashIcon } from '@phosphor-icons/react'
import { DECK_VOLUME_MAX, DEFAULT_DECK_AUDIO, type DeckAudio } from '../../../shared/audio-levels'
import type { LiveDeckTarget } from './live-deck-sound'
import { VolumeSlider } from './VolumeSlider'
import { useDebouncedSave } from './useDebouncedSave'
import { BOOST_HINT, boosted } from './volume'

/**
 * Mute and level of the deck on air, in the transport bar. Previews at once and saves 150 ms
 * after the last change. Mount it with `key={target.deckId}`: unmounting flushes, so a pending
 * value goes to the deck it was set on, never to the next one.
 */
export function LiveDeckSound({
  target,
  name,
  onSave
}: {
  target: LiveDeckTarget | null
  name: string | null
  onSave(target: LiveDeckTarget, audio: DeckAudio): void
}): React.JSX.Element {
  const saved = target?.audio ?? DEFAULT_DECK_AUDIO
  const [audio, setAudio] = useState<DeckAudio>(saved)
  const [seen, setSeen] = useState<DeckAudio>(saved)
  // Changed elsewhere ("Sound…", Deck settings): follow the saved level.
  if (seen.volume !== saved.volume || seen.muted !== saved.muted) {
    setSeen(saved)
    setAudio(saved)
  }
  const id = useId()
  const save = useDebouncedSave<{ target: LiveDeckTarget; audio: DeckAudio }>((v) =>
    onSave(v.target, v.audio)
  )

  const change = (next: DeckAudio): void => {
    if (!target) return
    setAudio(next)
    save.schedule({ target, audio: next })
  }

  return (
    <div
      className="live-sound"
      role="group"
      aria-label="Deck on air sound"
      title={target ? `Sound of ${name ?? 'the deck'} (on air)` : 'No deck on air'}
      data-no-shortcuts
      data-testid="live-sound"
      onKeyDown={(e) => {
        // The group owns the keyboard while focused; Escape gives it back to the transport.
        if (e.key === 'Escape') (e.target as HTMLElement).blur()
      }}
    >
      <button
        className="tbtn icon sound"
        aria-label="Mute this deck on air"
        aria-pressed={target !== null && audio.muted}
        disabled={!target}
        data-testid="live-mute"
        onClick={() => change({ ...audio, muted: !audio.muted })}
      >
        {target && audio.muted ? (
          <SpeakerSlashIcon size={18} aria-hidden="true" />
        ) : (
          <SpeakerLowIcon size={18} aria-hidden="true" />
        )}
      </button>
      <span title={target && boosted(audio.volume) ? BOOST_HINT : undefined}>
        <VolumeSlider
          id={`${id}-volume`}
          label="Volume"
          compact
          max={DECK_VOLUME_MAX}
          ariaLabel="Volume of the deck on air"
          testId="live-volume"
          value={audio.volume}
          disabled={!target}
          onChange={(volume) => change({ ...audio, volume })}
        />
      </span>
    </div>
  )
}
