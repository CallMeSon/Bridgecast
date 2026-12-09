import { useEffect, useRef, useState } from 'react'
import {
  ChevronLeft,
  ChevronRight,
  EyeOff,
  Headphones,
  Image,
  Snowflake,
  Volume2,
  VolumeX
} from 'lucide-react'
import type { DeckAudio } from '../../../shared/audio-levels'
import { kvOnAir, type Action, type ProgramState } from '../../../shared/program'
import type { DeckMeta } from '../../../shared/types'
import { positionParts } from './transport'
import { AudioMeter } from './AudioMeter'
import type { LiveDeckTarget } from './live-deck-sound'
import { LiveDeckSound } from './LiveDeckSound'
import type { MonitorSound } from '../use-monitor-sound'
import { Button } from './ui/button'
import { Kbd } from './ui/kbd'
import { Toast } from './ui/toast'
import { Tip } from './ui/tooltip'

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
  freezeHint = null,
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
  /** Why unfreeze is refused now (web page not ready); null otherwise. */
  freezeHint?: string | null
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
      <Tip content="Previous (←)">
        <Button
          variant="outline"
          size="transport"
          aria-label="Previous slide"
          disabled={!canPrev}
          onClick={() => onAction({ type: 'prev' })}
        >
          <ChevronLeft size={18} strokeWidth={2.5} aria-hidden="true" />
        </Button>
      </Tip>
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
      <Tip content="Next (Space or →)">
        <Button
          variant="outline"
          size="transport"
          aria-label="Next slide"
          disabled={!canNext}
          onClick={() => onAction({ type: 'next' })}
        >
          <ChevronRight size={18} strokeWidth={2.5} aria-hidden="true" />
        </Button>
      </Tip>
      <span className="sepv" aria-hidden="true" />
      <button
        className="tbtn hold"
        aria-pressed={state.frozen}
        disabled={!canFreeze}
        title={freezeHint ?? undefined}
        onClick={() => onAction({ type: 'toggleFreeze' })}
      >
        <Snowflake size={16} aria-hidden="true" />
        Freeze <Kbd>F</Kbd>
      </button>
      <button
        className="tbtn hold"
        aria-pressed={kvOnAir(state)}
        disabled={state.kvUrl === null}
        title={state.kvUrl === null ? 'No key visual yet. Add one in the Decks panel.' : undefined}
        onClick={() => onAction({ type: 'toggleKv' })}
      >
        <Image size={16} aria-hidden="true" />
        KV <Kbd>K</Kbd>
      </button>
      <span className="sepv" aria-hidden="true" />
      <button
        className="tbtn hold"
        aria-pressed={state.black}
        onClick={() => onAction({ type: 'toggleBlack' })}
      >
        <EyeOff size={16} aria-hidden="true" />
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
        <Tip
          content={
            monitor
              ? 'Monitor on: this window plays the Program sound too. Click to stop.'
              : 'Monitor: also play the Program sound in this window (for headphones).'
          }
        >
          <button
            className="tbtn icon sound"
            aria-label="Monitor on this PC"
            aria-pressed={monitor === true}
            disabled={monitor === null}
            data-testid="transport-monitor"
            onClick={onToggleMonitor}
          >
            <Headphones size={18} strokeWidth={monitor ? 2.5 : 1.75} aria-hidden="true" />
          </button>
        </Tip>
        <Tip content={muted ? 'Output sound muted. Click to unmute.' : 'Mute output sound'}>
          <button
            className="tbtn icon sound"
            aria-label="Mute output sound"
            aria-pressed={muted === true}
            disabled={muted === null}
            data-testid="transport-mute"
            onClick={onToggleMute}
          >
            {muted ? (
              <VolumeX size={18} aria-hidden="true" />
            ) : (
              <Volume2 size={18} aria-hidden="true" />
            )}
          </button>
        </Tip>
      </div>
      {toast && state.black && (
        <Toast
          data-testid="black-toast"
          style={{ bottom: 'calc(100% + var(--meta-h) + var(--zoom-h) + 8px)' }}
        >
          <span>Black on air. The audience sees black.</span>
          <Button
            variant="outline"
            size="sm"
            className="text-xs font-semibold"
            onClick={() => {
              setToast(false)
              onAction({ type: 'toggleBlack' })
            }}
          >
            Undo <Kbd>B</Kbd>
          </Button>
        </Toast>
      )}
    </div>
  )
}
