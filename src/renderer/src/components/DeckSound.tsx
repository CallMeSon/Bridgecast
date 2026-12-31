import { useEffect, useId, useState } from 'react'
import {
  PPT_LEVEL_HINT,
  deckVolumeMax,
  pptLevelControl,
  pptSoundsItself,
  sanitizeDeckAudio,
  type DeckAudio
} from '../../../shared/audio-levels'
import { useEngine } from '../slideshow'
import type { DeckMeta } from '../../../shared/types'
import { Switch } from './Switch'
import { AnchoredPopover } from './ui-v2/bridgecast/anchored'
import { useCloseOnWindowLeave } from './ui/portal'
import { VolumeSlider } from './VolumeSlider'
import { useDeckAudioDraft } from './useDeckAudioDraft'
import { BOOST_HINT, boosted } from './volume'

interface Props {
  deck: DeckMeta
  /** Where the deck menu was (viewport pixels); the popover opens there. */
  at: { x: number; y: number }
  /** Saves the level (App updates the deck and the output). Resolves on its own errors. */
  onSave(audio: DeckAudio): Promise<unknown> | void
  /** Close; `restoreFocus` when the keyboard closed it and the deck's row should take focus. */
  onClose(restoreFocus: boolean): void
}

/**
 * Sound of one deck (volume and mute), opened from "Sound…" in the deck menu. It
 * previews at once, saves 150 ms after the last change and flushes when it closes,
 * so a take of this deck's video slide always plays at the level shown here.
 * Focus goes to the volume slider; Escape, a click outside or Tab out closes it. The box is
 * a Popover at the point of the menu, in the window of the panel (a pop-out has its own).
 */
export function DeckSound({ deck, at, onSave, onClose }: Props): React.JSX.Element {
  // The box mounts a moment after this component (portal): the listeners wait for it.
  const [el, setEl] = useState<HTMLDivElement | null>(null)
  useCloseOnWindowLeave(() => onClose(false))

  useEffect(() => {
    if (!el) return
    // The window the popover is in (a pop-out has its own).
    const win = el.ownerDocument.defaultView!
    // The slider thumb is hidden until it is measured: focus on the next frame.
    const focusing = win.requestAnimationFrame(() =>
      el.querySelector<HTMLElement>('input[type=range]')?.focus()
    )
    const outside = (e: PointerEvent): void => {
      if (!el.contains(e.target as Node)) onClose(false)
    }
    // Leaving the window must not leave a stray popover behind.
    const blur = (): void => onClose(false)
    win.addEventListener('pointerdown', outside, true)
    win.addEventListener('blur', blur)
    win.addEventListener('resize', blur)
    return () => {
      win.cancelAnimationFrame(focusing)
      win.removeEventListener('pointerdown', outside, true)
      win.removeEventListener('blur', blur)
      win.removeEventListener('resize', blur)
    }
    // Registered once for the life of the box.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [el])

  return (
    <AnchoredPopover at={at} className="w-80 rounded-xl">
      <div
        ref={setEl}
        role="dialog"
        className="flex min-h-0 flex-col gap-4 overflow-y-auto p-4"
        aria-label={`Sound of ${deck.name}`}
        data-slot="popover-content"
        data-open=""
        data-no-shortcuts=""
        data-testid="deck-sound"
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return
          e.stopPropagation()
          onClose(true)
        }}
        onBlur={(e) => {
          // Tab (or a click) to something outside the popover closes it, like the menu.
          const to = e.relatedTarget as Node | null
          if (to && !e.currentTarget.contains(to)) onClose(false)
        }}
      >
        <div>
          <h2 className="pop-title">Deck sound</h2>
          <p className="hint deck-sound-name" title={deck.name}>
            {deck.name}
          </p>
        </div>
        <DeckSoundFields deck={deck} onSave={onSave} />
      </div>
    </AnchoredPopover>
  )
}

/**
 * Volume and mute of one deck. Previews at once, saves 150 ms after the last change and
 * flushes on unmount, and follows changes made elsewhere. Used by the deck menu popover ("Sound...");
 * mount it with `key={deck.id}` so a different deck starts from its own level.
 */
export function DeckSoundFields({
  deck,
  onSave
}: {
  deck: DeckMeta
  onSave(audio: DeckAudio): Promise<unknown> | void
}): React.JSX.Element {
  const [audio, edit] = useDeckAudioDraft(sanitizeDeckAudio(deck.audio))
  const id = useId()
  const max = deckVolumeMax(deck.playback, navigator.platform)
  const volume = Math.min(max, audio.volume)
  const engine = useEngine()
  const pptHint =
    pptSoundsItself(deck.playback, navigator.platform, engine) &&
    pptLevelControl(navigator.platform)
  const change = (next: DeckAudio): void => edit(next, onSave)

  return (
    <>
      <VolumeSlider
        id={`${id}-volume`}
        label="Volume"
        value={volume}
        max={max}
        testId="deck-volume"
        muted={audio.muted}
        onChange={(v) => change({ ...audio, volume: v })}
      />
      {max > 100 && boosted(volume) && <span className="hint">{BOOST_HINT}</span>}
      {pptHint && (
        <span className="hint" data-testid="deck-ppt-note">
          {PPT_LEVEL_HINT}
        </span>
      )}
      <div className="pop-head">
        <label className="row-label" id={`${id}-mute-title`} htmlFor={`${id}-mute`}>
          Mute deck
        </label>
        <Switch
          id={`${id}-mute`}
          labelledBy={`${id}-mute-title`}
          checked={audio.muted}
          testId="deck-mute"
          onChange={(muted) => change({ ...audio, muted })}
        />
      </div>
    </>
  )
}
