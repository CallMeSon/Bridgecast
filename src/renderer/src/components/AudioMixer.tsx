import { useId, useRef, useState } from 'react'
import {
  PPT_LEVEL_HINT,
  PPT_MONITOR_OFF,
  deckVolumeMax,
  pptLevelControl,
  pptSoundsItself,
  pptSoundLocked,
  pptSoundNote,
  MASTER_VOLUME_MAX,
  type AudioRouteMode,
  type DeckAudio
} from '../../../shared/audio-levels'
import { useEngine } from '../slideshow'
import type { AudioSettings } from '../../../shared/settings'
import type { DeckMeta } from '../../../shared/types'
import { buildStrips, resetVolume, type StripModel } from '../mixer-model'
import type { MonitorSound } from '../use-monitor-sound'
import { DeckSound } from './DeckSound'
import { AlertTriangle, Headphones01, Settings01, VolumeMax, VolumeX } from './icons'
import { ButtonWithTooltip } from './ui-v2/button-with-tooltip'
import { cx } from './ui-v2/cx'
import { Tip } from './ui/tooltip'
import { MixerFader } from './MixerFader'
import { useDebouncedSave } from './useDebouncedSave'
import { useDeckAudioDraft } from './useDeckAudioDraft'
import { ZoneMeter } from './ZoneMeter'

interface Props {
  decks: DeckMeta[]
  shownDeckId: string | null
  audio: AudioSettings | null
  muted: boolean | null
  monitor: boolean | null
  /** A PowerPoint deck is on air or selected (Monitor stays off; on macOS controls stay off). */
  pptSound: boolean
  sound: MonitorSound
  audioRoute: AudioRouteMode
  /** The tab is visible: only then does a meter run. */
  active: boolean
  onDeckAudio(deckId: string, a: DeckAudio): Promise<unknown> | void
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
  pptSound,
  sound,
  audioRoute,
  active,
  onDeckAudio,
  onMasterVolume,
  onToggleMute,
  onToggleMonitor
}: Props): React.JSX.Element {
  const id = useId()
  const strips = buildStrips(decks, shownDeckId, audioRoute, sound.webBoostBlocked)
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

  const masterLocked = pptSound && !pptLevelControl(navigator.platform)
  const hasLockedPpt =
    masterLocked || decks.some((d) => pptSoundLocked(d.playback, navigator.platform))
  // The hint names PowerPoint's own volume, which the player does not touch.
  const engine = useEngine()
  const hasControlledPpt =
    !hasLockedPpt &&
    (pptSound || decks.some((d) => pptSoundsItself(d.playback, navigator.platform, engine)))

  return (
    <section className="mixer" aria-label="Audio mixer" data-no-shortcuts data-testid="audio-mixer">
      {sound.out.limiterFailed && (
        <p className="mixer-note" role="status" data-testid="mixer-limiter-note">
          Limiter unavailable: volume is capped at 100%.
        </p>
      )}
      {(hasLockedPpt || hasControlledPpt) && (
        <p className="mixer-note" role="status" data-testid="mixer-ppt-note">
          {hasLockedPpt ? pptSoundNote(navigator.platform) : PPT_LEVEL_HINT}
        </p>
      )}
      <div className="mixer-body">
        <div className="mstrip master" data-testid="mixer-master">
          <h3 className="mstrip-name">Master</h3>
          <span className="mstrip-tag" />
          <MixerFader
            id={`${id}-master`}
            label="Master volume"
            value={master}
            max={MASTER_VOLUME_MAX}
            disabled={masterLocked}
            dim={masterLocked}
            onChange={(v) => {
              setMaster(v)
              saveMaster.schedule(v)
            }}
            testId="mixer-master-fader"
            meter={
              <ZoneMeter
                out={sound.out}
                muted={muted === true}
                active={active}
                resetKey={shownDeckId}
                size="large"
                orient="v"
              />
            }
          />
          <div className="mstrip-btns">
            <ButtonWithTooltip
              size="xs"
              color="tertiary"
              iconLeading={Headphones01}
              aria-label="Monitor on this PC"
              aria-pressed={monitor === true && !pptSound}
              isDisabled={monitor === null || pptSound}
              data-testid="mixer-monitor"
              tooltip={
                pptSound
                  ? PPT_MONITOR_OFF
                  : monitor
                    ? 'Monitor on: this window plays the Program sound too. Click to stop.'
                    : 'Monitor: also play the Program sound in this window (for headphones).'
              }
              onPress={onToggleMonitor}
              className={cx(monitor === true && !pptSound && PRESSED_BRAND)}
            />
            <ButtonWithTooltip
              size="xs"
              color="tertiary"
              iconLeading={muted ? VolumeX : VolumeMax}
              aria-label="Mute output sound"
              aria-pressed={muted === true && !masterLocked}
              isDisabled={muted === null || masterLocked}
              data-testid="mixer-mute"
              tooltip={muted ? 'Output sound muted. Click to unmute.' : 'Mute output sound'}
              onPress={onToggleMute}
              className={cx(muted === true && !masterLocked && PRESSED_ERROR)}
            />
          </div>
        </div>
        <span className="mixer-divider" aria-hidden="true" />
        <div className="mixer-decks" role="group" aria-label="Deck channels">
          {strips.length === 0 && <p className="hint">This event has no decks yet.</p>}
          {strips.map((s) => {
            const playback = decks.find((d) => d.id === s.deckId)?.playback
            return (
              <DeckStrip
                key={s.deckId}
                strip={s}
                locked={pptSoundLocked(playback, navigator.platform)}
                max={deckVolumeMax(playback, navigator.platform)}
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
            )
          })}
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

const BOOST_BLOCKED = 'This deck plays at 100% at most right now.'
const PRESSED_BRAND =
  'bg-utility-brand-50 text-utility-brand-700 hover:bg-utility-brand-100 hover:text-utility-brand-700 *:data-icon:text-utility-brand-600'
const PRESSED_ERROR =
  'bg-utility-error-50 text-utility-error-700 hover:bg-utility-error-100 hover:text-utility-error-700 *:data-icon:text-utility-error-600'

function DeckStrip({
  strip,
  locked,
  max,
  sound,
  active,
  masterMuted,
  onDeckAudio,
  onOpenSound,
  gearRef
}: {
  strip: StripModel
  /** PowerPoint plays this deck's sound and Bridgecast cannot set its level (macOS). */
  locked: boolean
  /** Top of the fader range: 100 for PowerPoint decks, 400 otherwise. */
  max: number
  sound: MonitorSound
  active: boolean
  masterMuted: boolean
  onDeckAudio(deckId: string, a: DeckAudio): Promise<unknown> | void
  onOpenSound(deckId: string, at: { x: number; y: number }): void
  gearRef(el: HTMLButtonElement | null): void
}): React.JSX.Element {
  const id = useId()
  const [a, edit] = useDeckAudioDraft({ volume: strip.volume, muted: strip.muted })
  const volume = Math.min(max, a.volume)
  const change = (next: DeckAudio): void => edit(next, (v) => onDeckAudio(strip.deckId, v))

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
      <div className="mstrip-tags">
        <span className="mstrip-tag" data-testid="mixer-onair">
          {strip.onAir ? 'ON AIR' : !strip.hasSound ? 'No sound' : ''}
        </span>
        {strip.onAir && !strip.hasSound && <span className="mstrip-tag">No sound</span>}
      </div>
      <MixerFader
        id={`${id}-vol`}
        label={`Volume of ${strip.name}`}
        value={volume}
        max={max}
        detent={max > 100 ? 100 : undefined}
        db
        dim={!strip.hasSound || locked}
        disabled={locked}
        testId="mixer-deck-fader"
        onChange={(v) => change({ ...a, volume: v })}
        onReset={() => change({ ...a, volume: resetVolume() })}
        warning={
          strip.boostBlocked &&
          volume > 100 && (
            <Tip content={BOOST_BLOCKED}>
              <button
                type="button"
                className="absolute bottom-px left-full flex rounded border-0 bg-transparent p-px text-fg-warning-primary outline-focus-ring focus-visible:outline-2"
                aria-label={BOOST_BLOCKED}
                data-testid="mixer-boost-warn"
              >
                <AlertTriangle size={14} aria-hidden="true" />
              </button>
            </Tip>
          )
        }
        meter={
          <ZoneMeter
            out={sound.out}
            muted={a.muted || masterMuted}
            active={active && strip.onAir}
            resetKey={null}
            size="small"
            orient="v"
          />
        }
      />
      <div className="mstrip-btns">
        <ButtonWithTooltip
          size="xs"
          color="secondary"
          iconLeading={a.muted ? VolumeX : VolumeMax}
          aria-pressed={a.muted && !locked}
          isDisabled={locked}
          aria-label={`Mute ${strip.name}`}
          data-testid="mixer-deck-mute"
          tooltip={a.muted ? 'Deck muted. Click to unmute.' : 'Mute this deck'}
          onPress={() => change({ ...a, muted: !a.muted })}
          className={cx(a.muted && !locked && PRESSED_ERROR)}
        />
        <ButtonWithTooltip
          size="xs"
          color="tertiary"
          iconLeading={Settings01}
          aria-label={`Sound settings of ${strip.name}`}
          data-testid="mixer-deck-gear"
          isDisabled={locked}
          tooltip="Deck sound"
          onPress={(e) => {
            const btn = e.target as HTMLElement
            gearRef(btn as HTMLButtonElement)
            const r = btn.getBoundingClientRect()
            onOpenSound(strip.deckId, { x: r.left, y: r.bottom + 4 })
          }}
        />
      </div>
    </div>
  )
}
