import { useEffect, useRef, useState } from 'react'
import {
  CaretLeftIcon,
  CaretRightIcon,
  EyeSlashIcon,
  HeadphonesIcon,
  ImageIcon,
  SnowflakeIcon,
  SpeakerHighIcon,
  SpeakerSlashIcon
} from '@phosphor-icons/react'
import type { DeckAudio } from '../../../shared/audio-levels'
import { kvOnAir, type Action, type ProgramState } from '../../../shared/program'
import type { DeckMeta } from '../../../shared/types'
import { positionParts } from './transport'
import { AudioMeter } from './AudioMeter'
import type { LiveDeckTarget } from './live-deck-sound'
import { LiveDeckSound } from './LiveDeckSound'
import type { MonitorSound } from '../use-monitor-sound'
import { Kbd } from './ui/kbd'

/** How long the Black toast stays up. */
const TOAST_MS = 4000

/**
 * The one slim transport row under the monitor: Prev, position, Next, then the hold
 * buttons Freeze and KV, a gap, Black alone, and at the right end the sound of the
 * deck on air, Monitor and the output sound button (the same flag as Mute all in Controls > Output).
 */
export function TransportBar({
  state,
  deck,
  canPrev,
  canNext,
  canFreeze,
  muted,
  onToggleMute,
  sound,
  monitor,
  onToggleMonitor,
  liveSound,
  liveDeckName,
  onSetLiveSound,
  onAction
}: {
  state: ProgramState
  deck: DeckMeta | null
  canPrev: boolean
  canNext: boolean
  /** Freezing needs a slide on the output; unfreezing is always possible. */
  canFreeze: boolean
  /** Output sound muted; null while the settings load (the button is disabled). */
  muted: boolean | null
  onToggleMute(): void
  /** The operator window's sound (level meter source). */
  sound: MonitorSound
  /** Monitor: this window plays the sound while an output does too; null while settings load. */
  monitor: boolean | null
  onToggleMonitor(): void
  /** The deck on air and its sound; null when there is none. */
  liveSound: LiveDeckTarget | null
  liveDeckName: string | null
  onSetLiveSound(target: LiveDeckTarget, audio: DeckAudio): Promise<unknown> | void
  onAction(a: Action): void
}): React.JSX.Element {
  const [toast, setToast] = useState(false)
  const was = useRef(state.black)
  // Black turned on (button or B): say so and offer Undo. Off again: the toast goes.
  useEffect(() => {
    if (state.black === was.current) return
    was.current = state.black
    setToast(state.black)
    if (!state.black) return
    const t = window.setTimeout(() => setToast(false), TOAST_MS)
    return () => window.clearTimeout(t)
  }, [state.black])
  const [cur, total] = deck ? positionParts(state.index, deck.slides.length) : ['', '']
  return (
    <div className="transport" data-testid="transport">
      <button
        className="tbtn icon"
        aria-label="Previous slide"
        title="Previous (←)"
        disabled={!canPrev}
        onClick={() => onAction({ type: 'prev' })}
      >
        <CaretLeftIcon size={18} weight="bold" aria-hidden="true" />
      </button>
      {deck?.source !== 'web' && (
        <span
          className="tpos"
          title="Operator position. While Freeze is on, it can differ from what is on air."
          data-testid="pos"
        >
          {deck ? (
            <>
              {cur}
              <small> / {total}</small>
            </>
          ) : (
            ''
          )}
        </span>
      )}
      <button
        className="tbtn icon next"
        aria-label="Next slide"
        title="Next (Space or →)"
        disabled={!canNext}
        onClick={() => onAction({ type: 'next' })}
      >
        <CaretRightIcon size={18} weight="bold" aria-hidden="true" />
      </button>
      <span className="sepv" aria-hidden="true" />
      <button
        className="tbtn hold"
        aria-pressed={state.frozen}
        disabled={!canFreeze}
        onClick={() => onAction({ type: 'toggleFreeze' })}
      >
        <SnowflakeIcon size={16} aria-hidden="true" />
        Freeze <Kbd>F</Kbd>
      </button>
      <button
        className="tbtn hold"
        aria-pressed={kvOnAir(state)}
        disabled={state.kvUrl === null}
        title={state.kvUrl === null ? 'No key visual yet. Add one in the Decks panel.' : undefined}
        onClick={() => onAction({ type: 'toggleKv' })}
      >
        <ImageIcon size={16} aria-hidden="true" />
        KV <Kbd>K</Kbd>
      </button>
      <span className="sepv" aria-hidden="true" />
      <button
        className="tbtn hold"
        aria-pressed={state.black}
        onClick={() => onAction({ type: 'toggleBlack' })}
      >
        <EyeSlashIcon size={16} aria-hidden="true" />
        Black <Kbd>B</Kbd>
      </button>
      <span className="spacer" />
      <div className="tsound">
        <AudioMeter sound={sound} muted={muted === true} />
        <LiveDeckSound
          key={liveSound?.deckId ?? ''}
          target={liveSound}
          name={liveDeckName}
          onSave={onSetLiveSound}
        />
        <button
          className="tbtn icon sound"
          aria-label="Monitor on this PC"
          aria-pressed={monitor === true}
          disabled={monitor === null}
          title={
            monitor
              ? 'Monitor on: this window plays the Program sound too. Click to stop.'
              : 'Monitor: also play the Program sound in this window (for headphones).'
          }
          data-testid="transport-monitor"
          onClick={onToggleMonitor}
        >
          <HeadphonesIcon size={18} weight={monitor ? 'fill' : 'regular'} aria-hidden="true" />
        </button>
        <button
          className="tbtn icon sound"
          aria-label="Mute output sound"
          aria-pressed={muted === true}
          disabled={muted === null}
          title={muted ? 'Output sound muted. Click to unmute.' : 'Mute output sound'}
          data-testid="transport-mute"
          onClick={onToggleMute}
        >
          {muted ? (
            <SpeakerSlashIcon size={18} aria-hidden="true" />
          ) : (
            <SpeakerHighIcon size={18} aria-hidden="true" />
          )}
        </button>
      </div>
      {toast && state.black && (
        <div className="toast" role="status" data-testid="black-toast">
          <span>Black on air. The audience sees black.</span>
          <button
            onClick={() => {
              setToast(false)
              onAction({ type: 'toggleBlack' })
            }}
          >
            Undo <Kbd>B</Kbd>
          </button>
        </div>
      )}
    </div>
  )
}
