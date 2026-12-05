import { useId } from 'react'
import { Volume1, VolumeX } from 'lucide-react'
import { DECK_VOLUME_MAX, DEFAULT_DECK_AUDIO, type DeckAudio } from '../../../shared/audio-levels'
import type { LiveDeckTarget } from './live-deck-sound'
import { VolumeSlider } from './VolumeSlider'
import { useDeckAudioDraft } from './useDeckAudioDraft'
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
  /** Resolves when the save has answered; it handles its own errors. */
  onSave(target: LiveDeckTarget, audio: DeckAudio): Promise<unknown> | void
}): React.JSX.Element {
  const [audio, edit] = useDeckAudioDraft(target?.audio ?? DEFAULT_DECK_AUDIO)
  const id = useId()

  const change = (next: DeckAudio): void => {
    if (target) edit(next, (sent) => onSave(target, sent))
  }

  return (
    <div
      className="live-sound"
      role="group"
      aria-label="Deck on air sound"
      title={target ? `Sound of ${name ?? 'the deck'} (on air)` : 'No deck on air'}
      data-no-shortcuts
      data-testid="live-sound"
      onPointerDown={(e) => {
        // Mouse use must not keep focus, or the next Space or clicker press would act here and
        // not on the slides. Keyboard focus (Tab) is untouched.
        const group = e.currentTarget
        const doc = group.ownerDocument
        const release = (): void => {
          const el = doc.activeElement as HTMLElement | null
          // The number field was clicked on purpose: it keeps its focus until Enter or Escape.
          if (el && group.contains(el) && !el.matches('input[type=text]')) el.blur()
        }
        // A frame later: the slider takes its focus on release, after this listener.
        doc.addEventListener('pointerup', () => doc.defaultView?.requestAnimationFrame(release), {
          once: true
        })
      }}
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
          <VolumeX size={18} aria-hidden="true" />
        ) : (
          <Volume1 size={18} aria-hidden="true" />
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
          muted={target !== null && audio.muted}
          onChange={(volume) => change({ ...audio, volume })}
        />
      </span>
    </div>
  )
}
