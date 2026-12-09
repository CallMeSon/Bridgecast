import { useId, useRef } from 'react'
import { DECK_VOLUME_MAX, DEFAULT_DECK_AUDIO, type DeckAudio } from '../../../shared/audio-levels'
import { faderStep } from '../mixer-model'
import type { LiveDeckTarget } from './live-deck-sound'
import { VolumeMin, VolumeX } from './icons'
import { ButtonWithTooltip } from './ui-v2/button-with-tooltip'
import { CompactSlider } from './ui-v2/compact-slider'
import { cx } from './ui-v2/cx'
import { useDeckAudioDraft } from './useDeckAudioDraft'
import { useVolumeWheel } from './useVolumeWheel'
import { BOOST_HINT, boosted } from './volume'
import { VolumeNumber } from './VolumeNumber'

/**
 * Mute and level of the deck on air, in the transport bar (or Sound popover when narrow).
 * Previews at once and saves 150 ms after the last change. Mount it with `key={target.deckId}`:
 * unmounting flushes, so a pending value goes to the deck it was set on, never to the next one.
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
  const sliderRow = useRef<HTMLDivElement>(null)
  const disabled = !target
  const isMuted = target !== null && audio.muted

  const change = (next: DeckAudio): void => {
    if (target) edit(next, (sent) => onSave(target, sent))
  }

  useVolumeWheel(sliderRow, {
    value: audio.volume,
    max: DECK_VOLUME_MAX,
    disabled,
    onChange: (volume) => change({ ...audio, volume })
  })

  return (
    <div
      className="live-sound inline-flex flex-none items-center gap-1"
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
      <ButtonWithTooltip
        size="sm"
        color="tertiary"
        iconLeading={isMuted ? VolumeX : VolumeMin}
        aria-label="Mute this deck on air"
        aria-pressed={isMuted}
        isDisabled={disabled}
        data-testid="live-mute"
        tooltip={isMuted ? 'Unmute this deck on air' : 'Mute this deck on air'}
        onPress={() => change({ ...audio, muted: !audio.muted })}
        className={cx(
          isMuted &&
            'bg-utility-brand-50 text-utility-brand-700 hover:bg-utility-brand-100 hover:text-utility-brand-700 *:data-icon:text-utility-brand-600'
        )}
      />
      <div
        ref={sliderRow}
        className="inline-flex items-center gap-1.5"
        title={target && boosted(audio.volume) ? BOOST_HINT : undefined}
      >
        <CompactSlider
          className="w-14"
          minValue={0}
          maxValue={DECK_VOLUME_MAX}
          step={1}
          mark={100}
          value={audio.volume}
          isDisabled={disabled}
          muted={isMuted}
          ariaLabel="Volume of the deck on air"
          ariaValueText={`${audio.volume}%`}
          testId="live-volume"
          onChange={(volume) => change({ ...audio, volume })}
          onThumbKeyDown={(e) => {
            if (e.key !== 'PageUp' && e.key !== 'PageDown') return
            e.preventDefault()
            change({ ...audio, volume: faderStep(audio.volume, e.key, DECK_VOLUME_MAX) })
          }}
        />
        <VolumeNumber
          value={audio.volume}
          max={DECK_VOLUME_MAX}
          resetKey={id}
          disabled={disabled}
          ariaLabel="Volume of the deck on air (percent)"
          testId="live-volume"
          className="live-vol-num"
          onChange={(volume) => change({ ...audio, volume })}
        />
      </div>
    </div>
  )
}
