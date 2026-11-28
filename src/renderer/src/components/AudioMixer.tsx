import { useId, useRef, useState } from 'react'
import {
  GearSixIcon,
  HeadphonesIcon,
  SpeakerHighIcon,
  SpeakerSlashIcon
} from '@phosphor-icons/react'
import {
  DECK_VOLUME_MAX,
  MASTER_VOLUME_MAX,
  type AudioRouteMode,
  type DeckAudio
} from '../../../shared/audio-levels'
import type { AudioSettings } from '../../../shared/settings'
import type { DeckMeta } from '../../../shared/types'
import { buildStrips, resetVolume, type StripModel } from '../mixer-model'
import type { MonitorSound } from '../use-monitor-sound'
import { DeckSound } from './DeckSound'
import { MixerFader } from './MixerFader'
import { useDebouncedSave } from './useDebouncedSave'
import { ZoneMeter } from './ZoneMeter'

interface Props {
  decks: DeckMeta[]
  shownDeckId: string | null
  audio: AudioSettings | null
  muted: boolean | null
  monitor: boolean | null
  sound: MonitorSound
  audioRoute: AudioRouteMode
  /** The tab is visible: only then does a meter run. */
  active: boolean
  onDeckAudio(deckId: string, a: DeckAudio): void
  onMasterVolume(v: number): void
  onToggleMute(): void
  onToggleMonitor(): void
}

/**
 * vMix-style mixer: the Master strip stays at the left, one strip per deck of the event scrolls
 * sideways. Props only, so it can live in a tab now and a dock panel later. The Master meter
 * is the Program meter; only the on-air deck's strip moves.
 */
export function AudioMixer({
  decks,
  shownDeckId,
  audio,
  muted,
  monitor,
  sound,
  audioRoute,
  active,
  onDeckAudio,
  onMasterVolume,
  onToggleMute,
  onToggleMonitor
}: Props): React.JSX.Element {
  const id = useId()
  const strips = buildStrips(decks, shownDeckId, audioRoute)
  // The gear opens the deck's sound popover; it never touches the Program.
  const [soundAt, setSoundAt] = useState<{ deckId: string; x: number; y: number } | null>(null)
  const gearOf = useRef<Map<string, HTMLElement>>(new Map())
  const soundDeck = soundAt ? decks.find((d) => d.id === soundAt.deckId) : undefined
  const saved = audio?.masterVolume ?? MASTER_VOLUME_MAX
  // Local first so the fader never snaps back mid-drag; saved 150 ms after the last move.
  const [master, setMaster] = useState(saved)
  const [seenMaster, setSeenMaster] = useState(saved)
  const saveMaster = useDebouncedSave<number>(onMasterVolume)
  if (seenMaster !== saved) {
    setSeenMaster(saved)
    if (!saveMaster.pending()) setMaster(saved)
  }

  return (
    <section className="mixer" aria-label="Audio mixer" data-no-shortcuts data-testid="audio-mixer">
      {sound.out.limiterFailed && (
        <p className="mixer-note" role="status" data-testid="mixer-limiter-note">
          Limiter unavailable: volume is capped at 100%.
        </p>
      )}
      <div className="mixer-body">
        <div className="mstrip master" data-testid="mixer-master">
          <h3 className="mstrip-name">Master</h3>
          <div className="mstrip-main">
            <MixerFader
              id={`${id}-master`}
              label="Master volume"
              value={master}
              max={MASTER_VOLUME_MAX}
              onChange={(v) => {
                setMaster(v)
                saveMaster.schedule(v)
              }}
              testId="mixer-master-fader"
            />
            <ZoneMeter
              out={sound.out}
              muted={muted === true}
              active={active}
              resetKey={shownDeckId}
              size="large"
              orient="v"
            />
          </div>
          <div className="mstrip-btns">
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
              data-testid="mixer-monitor"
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
              data-testid="mixer-mute"
              onClick={onToggleMute}
            >
              {muted ? (
                <SpeakerSlashIcon size={18} aria-hidden="true" />
              ) : (
                <SpeakerHighIcon size={18} aria-hidden="true" />
              )}
            </button>
          </div>
        </div>
        <div className="mixer-decks" role="group" aria-label="Deck channels">
          {strips.length === 0 && <p className="hint">This event has no decks yet.</p>}
          {strips.map((s) => (
            <DeckStrip
              key={s.deckId}
              strip={s}
              sound={sound}
              active={active}
              masterMuted={muted === true}
              onDeckAudio={onDeckAudio}
              onOpenSound={(deckId, at) => setSoundAt({ deckId, ...at })}
              gearRef={(el) => {
                if (el) gearOf.current.set(s.deckId, el)
                else gearOf.current.delete(s.deckId)
              }}
            />
          ))}
        </div>
      </div>
      {soundAt && soundDeck && (
        <DeckSound
          key={soundAt.deckId}
          deck={soundDeck}
          at={soundAt}
          onSave={(a) => onDeckAudio(soundAt.deckId, a)}
          onClose={(restoreFocus) => {
            setSoundAt(null)
            if (restoreFocus) gearOf.current.get(soundAt.deckId)?.focus()
          }}
        />
      )}
    </section>
  )
}

function DeckStrip({
  strip,
  sound,
  active,
  masterMuted,
  onDeckAudio,
  onOpenSound,
  gearRef
}: {
  strip: StripModel
  sound: MonitorSound
  active: boolean
  masterMuted: boolean
  onDeckAudio(deckId: string, a: DeckAudio): void
  onOpenSound(deckId: string, at: { x: number; y: number }): void
  gearRef(el: HTMLButtonElement | null): void
}): React.JSX.Element {
  const id = useId()
  const [a, setA] = useState<DeckAudio>({ volume: strip.volume, muted: strip.muted })
  const save = useDebouncedSave<DeckAudio>((next) => onDeckAudio(strip.deckId, next))

  // Follow a save that came from elsewhere (Deck settings), but never overwrite a pending edit.
  const [seen, setSeen] = useState({ volume: strip.volume, muted: strip.muted })
  if (seen.volume !== strip.volume || seen.muted !== strip.muted) {
    setSeen({ volume: strip.volume, muted: strip.muted })
    if (!save.pending()) setA({ volume: strip.volume, muted: strip.muted })
  }

  const change = (next: DeckAudio): void => {
    setA(next)
    save.schedule(next)
  }

  return (
    <div
      className="mstrip"
      data-testid="mixer-strip"
      data-strip-deck={strip.deckId}
      data-on-air={String(strip.onAir)}
      data-dim={String(!strip.hasSound)}
    >
      <h3 className="mstrip-name" title={strip.name}>
        {strip.name}
      </h3>
      <span className="mstrip-tag" data-testid="mixer-onair">
        {strip.onAir ? 'ON AIR' : !strip.hasSound ? 'No sound' : ''}
      </span>
      <div className="mstrip-main">
        <MixerFader
          id={`${id}-vol`}
          label={`Volume of ${strip.name}`}
          value={a.volume}
          max={DECK_VOLUME_MAX}
          detent={100}
          db
          testId="mixer-deck-fader"
          onChange={(volume) => change({ ...a, volume })}
          onReset={() => change({ ...a, volume: resetVolume() })}
        />
        <ZoneMeter
          out={sound.out}
          muted={a.muted || masterMuted}
          active={active && strip.onAir}
          resetKey={null}
          size="small"
          orient="v"
        />
      </div>
      <div className="mstrip-btns">
        <button
          className="tbtn sound mstrip-m"
          aria-pressed={a.muted}
          aria-label={`Mute ${strip.name}`}
          title={a.muted ? 'Deck muted. Click to unmute.' : 'Mute this deck'}
          data-testid="mixer-deck-mute"
          onClick={() => change({ ...a, muted: !a.muted })}
        >
          {a.muted ? 'Muted' : 'M'}
        </button>
        <button
          className="tbtn icon sound"
          aria-label={`Sound settings of ${strip.name}`}
          title="Deck sound"
          data-testid="mixer-deck-gear"
          ref={gearRef}
          onClick={(e) => {
            const r = e.currentTarget.getBoundingClientRect()
            onOpenSound(strip.deckId, { x: r.left, y: r.bottom + 4 })
          }}
        >
          <GearSixIcon size={16} aria-hidden="true" />
        </button>
      </div>
      {strip.boostBlocked && (
        <p className="mixer-note" data-testid="mixer-boost-note">
          Boost above 100% does not apply to this deck right now.
        </p>
      )}
    </div>
  )
}
