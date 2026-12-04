import { useEffect, useId, useLayoutEffect, useRef } from 'react'
import { DECK_VOLUME_MAX, sanitizeDeckAudio, type DeckAudio } from '../../../shared/audio-levels'
import type { DeckMeta } from '../../../shared/types'
import { Switch } from './Switch'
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

const WIDTH = 340

/**
 * Sound of one deck (volume and mute), opened from "Sound…" in the deck menu. It
 * previews at once, saves 150 ms after the last change and flushes when it closes,
 * so a take of this deck's video slide always plays at the level shown here.
 * Focus goes to the volume slider; Escape, a click outside or Tab out closes it.
 */
export function DeckSound({ deck, at, onSave, onClose }: Props): React.JSX.Element {
  const ref = useRef<HTMLDivElement>(null)

  useEffect(() => {
    // The window the popover is in (a pop-out has its own).
    const win = ref.current!.ownerDocument.defaultView!
    // The slider thumb is hidden until it is measured: focus on the next frame.
    const focusing = win.requestAnimationFrame(() =>
      ref.current?.querySelector<HTMLElement>('input[type=range]')?.focus()
    )
    const outside = (e: PointerEvent): void => {
      if (!ref.current?.contains(e.target as Node)) onClose(false)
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
    // Registered once for the life of the popover.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  // Before paint, in the window the popover is in.
  useLayoutEffect(() => {
    const el = ref.current!
    const win = el.ownerDocument.defaultView!
    el.style.left = `${Math.max(8, Math.min(at.x, win.innerWidth - WIDTH - 8))}px`
    // Room for the popover including the two-line boost hint.
    el.style.top = `${Math.max(8, Math.min(at.y, win.innerHeight - 270))}px`
  }, [at.x, at.y])

  return (
    <div
      ref={ref}
      className="popover deck-sound"
      role="dialog"
      aria-label={`Sound of ${deck.name}`}
      data-no-shortcuts
      data-testid="deck-sound"
      style={{ width: WIDTH }}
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
  )
}

/**
 * Volume and mute of one deck. Previews at once, saves 150 ms after the last change and
 * flushes on unmount, and follows changes made elsewhere. Shared by the deck menu popover and the Deck settings section;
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
  const change = (next: DeckAudio): void => edit(next, onSave)

  return (
    <>
      <VolumeSlider
        id={`${id}-volume`}
        label="Volume"
        value={audio.volume}
        max={DECK_VOLUME_MAX}
        testId="deck-volume"
        muted={audio.muted}
        onChange={(volume) => change({ ...audio, volume })}
      />
      {boosted(audio.volume) && <span className="hint">{BOOST_HINT}</span>}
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
