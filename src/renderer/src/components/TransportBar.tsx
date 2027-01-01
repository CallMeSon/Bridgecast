import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import {
  PPT_LEVEL_HINT,
  PPT_MONITOR_OFF,
  deckVolumeMax,
  pptLevelControl,
  pptSoundNote,
  type DeckAudio
} from '../../../shared/audio-levels'
import { kvOnAir, type Action, type ProgramState } from '../../../shared/program'
import type { DeckMeta } from '../../../shared/types'
import { useDensity } from '../use-density'
import type { MonitorSound } from '../use-monitor-sound'
import { AudioMeter } from './AudioMeter'
import {
  ArrowLeft,
  ArrowRight,
  EyeOff,
  Headphones01,
  Image01,
  Snowflake01,
  VolumeMax,
  VolumeX
} from './icons'
import type { LiveDeckTarget } from './live-deck-sound'
import { LiveDeckSound } from './LiveDeckSound'
import { positionParts, soundFits } from './transport'
import { AnimatePresence, MotionDiv } from './ui/motion'
import { TOAST } from './ui/motion-look'
import { Button } from './ui-v2/base/buttons/button'
import { headerPress, headerPressStart } from './ui-v2/bridgecast/header-press'
import { ButtonWithTooltip } from './ui-v2/button-with-tooltip'
import { cx } from './ui-v2/cx'
import { OverlayPopover } from './ui-v2/popover'

/** How long the Black toast stays up. */
const TOAST_MS = 4000
/**
 * Natural width (px) of the inline sound group: separator, meter, deck mute, slider, number,
 * Monitor, Mute (about 297 px with sm buttons, less with xs).
 */
const SOUND_GROUP_W = 320
/** Narrowest the PowerPoint note may be beside the controls (its words wrap inside this). */
const SOUND_NOTE_W = 256
/** Minimum transport bar width (px) to show F / K / B shortcut chips on hold buttons. */
const KEY_HINT_MIN_W = 580
/** Below this width (px), transport tightens spacing and uses xs buttons so 412 px fits in one row. */
const TIGHT_BAR_MAX_W = 540

function KeyHint({ children }: { children: string }): React.JSX.Element {
  return (
    <kbd
      aria-hidden="true"
      className="ml-0.5 inline-flex h-4 min-w-4 items-center justify-center rounded-xs px-1 font-sans text-xs leading-none font-medium text-quaternary tabular-nums ring-1 ring-border-secondary ring-inset"
    >
      {children}
    </kbd>
  )
}

/**
 * The one slim transport row under the monitor: Prev, position, Next (icon-only primary),
 * then Freeze, KV, Black, and at the right end the sound group. When it does not fit on the
 * same row (or at compact density) it collapses into the Sound popover.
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
  pptSound,
  onToggleMonitor,
  liveSound,
  liveDeckName,
  onSetLiveSound,
  onAction,
  preview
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
  /** A PowerPoint deck is on air or selected (Monitor stays off; on macOS all sound controls stay off). */
  pptSound: boolean
  onToggleMonitor(): void
  /** The deck on air and its sound; null when there is none. */
  liveSound: LiveDeckTarget | null
  liveDeckName: string | null
  onSetLiveSound(target: LiveDeckTarget, audio: DeckAudio): Promise<unknown> | void
  onAction(a: Action): void
  /** Preview is on: Prev, the position and Next belong to it, and Put live appears. */
  preview?: {
    index: number
    canPrev: boolean
    canNext: boolean
    onPrev(): void
    onNext(): void
    putLive: { label: string; disabled: boolean }
    onPutLive(): void
  }
}): React.JSX.Element {
  const compact = useDensity() === 'compact'
  const barRef = useRef<HTMLDivElement>(null)
  const controlsRef = useRef<HTMLDivElement>(null)
  const [barWidth, setBarWidth] = useState(0)
  const [controlsWidth, setControlsWidth] = useState(0)
  const [toast, setToast] = useState(false)
  const was = useRef(state.black)

  // Layout effect: the first paint already has the right sound group (no flash).
  useLayoutEffect(() => {
    const el = barRef.current
    const controls = controlsRef.current
    if (!el || !controls || typeof ResizeObserver === 'undefined') return
    const update = (): void => {
      setBarWidth(el.clientWidth)
      setControlsWidth(controls.offsetWidth)
    }
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    ro.observe(controls)
    return () => ro.disconnect()
  }, [])

  // Black turned on (button or B): say so and offer Undo. Off again: the toast goes.
  useEffect(() => {
    if (state.black === was.current) return
    was.current = state.black
    setToast(state.black)
    if (!state.black) return
    const t = window.setTimeout(() => setToast(false), TOAST_MS)
    return () => window.clearTimeout(t)
  }, [state.black])

  const [cur, total] = deck
    ? positionParts(preview?.index ?? state.index, deck.slides.length)
    : ['00', '00']
  const soundLocked = pptSound && !pptLevelControl(navigator.platform)
  const tight = compact || (barWidth > 0 && barWidth < TIGHT_BAR_MAX_W)
  // Neither width depends on the choice made here, so it cannot flicker at the threshold.
  const narrowSound =
    compact ||
    !soundFits(barWidth, controlsWidth, soundLocked ? SOUND_NOTE_W : SOUND_GROUP_W, tight)
  const showHints = !compact && (barWidth === 0 || barWidth >= KEY_HINT_MIN_W)
  const btnSize = tight ? 'xs' : 'sm'
  const kvActive = kvOnAir(state)

  const monitorOn = monitor === true
  const deckSound = (
    <LiveDeckSound
      key={liveSound?.deckId ?? ''}
      target={liveSound}
      name={liveDeckName}
      max={deckVolumeMax(state.shown?.playback, navigator.platform)}
      hint={pptSound && !soundLocked ? PPT_LEVEL_HINT : undefined}
      onSave={onSetLiveSound}
    />
  )
  const monitorBtn = (
    <ButtonWithTooltip
      size={btnSize}
      color="tertiary"
      iconLeading={Headphones01}
      aria-label="Monitor on this PC"
      aria-pressed={monitorOn && !pptSound}
      isDisabled={monitor === null || pptSound}
      data-testid="transport-monitor"
      tooltip={
        pptSound
          ? PPT_MONITOR_OFF
          : monitorOn
            ? 'Monitor on: this window plays the Program sound too. Click to stop.'
            : 'Monitor: also play the Program sound in this window (for headphones).'
      }
      onPressStart={headerPressStart}
      onPress={headerPress(onToggleMonitor)}
      className={cx(
        monitorOn &&
          !pptSound &&
          'bg-utility-brand-50 text-utility-brand-700 hover:bg-utility-brand-100 hover:text-utility-brand-700 *:data-icon:text-utility-brand-600'
      )}
    />
  )
  const muteBtn = (
    <ButtonWithTooltip
      size={btnSize}
      color="tertiary"
      iconLeading={muted ? VolumeX : VolumeMax}
      aria-label="Mute output sound"
      aria-pressed={muted === true}
      isDisabled={muted === null}
      data-testid="transport-mute"
      tooltip={muted ? 'Output sound muted. Click to unmute.' : 'Mute output sound'}
      onPressStart={headerPressStart}
      onPress={headerPress(onToggleMute)}
      className={cx(
        muted === true &&
          'bg-utility-error-50 text-utility-error-700 hover:bg-utility-error-100 hover:text-utility-error-700 *:data-icon:text-utility-error-600'
      )}
    />
  )

  return (
    <div
      ref={barRef}
      className={cx(
        'transport relative flex flex-none flex-wrap items-center bg-primary_alt whitespace-nowrap',
        tight ? 'gap-x-1 gap-y-2 px-2 pt-2 pb-3' : 'gap-x-1.5 gap-y-2 px-4 pt-3 pb-4'
      )}
      data-testid="transport"
      data-transport="1"
    >
      <div
        ref={controlsRef}
        className={cx('flex flex-none flex-wrap items-center', tight ? 'gap-1' : 'gap-1.5')}
      >
        <ButtonWithTooltip
          size={btnSize}
          color="secondary"
          iconLeading={ArrowLeft}
          aria-label="Previous slide"
          tooltip="Previous (←)"
          isDisabled={!(preview ? preview.canPrev : canPrev)}
          onPressStart={headerPressStart}
          onPress={headerPress(preview ? preview.onPrev : () => onAction({ type: 'prev' }))}
        />

        {deck?.source !== 'web' && (
          <span
            className={cx(
              'tpos flex-none text-center font-semibold tabular-nums',
              deck ? 'text-primary' : 'text-quaternary',
              tight ? 'min-w-8 text-xs' : 'min-w-13 text-sm'
            )}
            title="Operator position. While Freeze is on, it can differ from what is on air."
            data-testid="pos"
          >
            {deck ? (
              <>
                {cur}
                <small className="font-normal text-quaternary"> / {total}</small>
              </>
            ) : (
              <>
                00
                <small className="font-normal text-quaternary"> / 00</small>
              </>
            )}
          </span>
        )}

        <ButtonWithTooltip
          size={btnSize}
          color="primary"
          iconLeading={ArrowRight}
          aria-label="Next slide"
          tooltip="Next (Space or →)"
          isDisabled={!(preview ? preview.canNext : canNext)}
          onPressStart={headerPressStart}
          onPress={headerPress(preview ? preview.onNext : () => onAction({ type: 'next' }))}
        />

        {preview && (
          <>
            {/* Next and Put live are both primary: the divider keeps a quick press on Next off it. */}
            <span className="mx-1.5 h-5 w-px flex-none bg-border-secondary" aria-hidden="true" />
            <Button
              size={btnSize}
              color="primary"
              isDisabled={preview.putLive.disabled}
              data-testid="put-live"
              onPressStart={headerPressStart}
              onPress={headerPress(preview.onPutLive)}
            >
              {preview.putLive.label}
            </Button>
          </>
        )}

        <span
          className={cx('h-5 w-px flex-none bg-border-secondary', !tight && 'mx-0.5')}
          aria-hidden="true"
        />

        <ButtonWithTooltip
          size={btnSize}
          color="secondary"
          iconLeading={Snowflake01}
          aria-label="Freeze"
          aria-pressed={state.frozen}
          tooltip={freezeHint ?? 'Freeze (F)'}
          isDisabled={!canFreeze}
          onPressStart={headerPressStart}
          onPress={headerPress(() => onAction({ type: 'toggleFreeze' }))}
          className={cx(
            state.frozen &&
              'bg-utility-blue-50 text-utility-blue-700 ring-utility-blue-300 hover:bg-utility-blue-100 hover:text-utility-blue-700 *:data-icon:text-utility-blue-600'
          )}
        />

        <ButtonWithTooltip
          size={btnSize}
          color="secondary"
          iconLeading={Image01}
          aria-pressed={kvActive}
          isDisabled={state.kvUrl === null}
          tooltip={
            state.kvUrl === null ? 'No key visual yet. Add one in the Decks panel.' : undefined
          }
          onPressStart={headerPressStart}
          onPress={headerPress(() => onAction({ type: 'toggleKv' }))}
          className={cx(
            kvActive &&
              'bg-utility-brand-50 text-utility-brand-700 ring-utility-brand-300 hover:bg-utility-brand-100 hover:text-utility-brand-700 *:data-icon:text-utility-brand-600'
          )}
        >
          <span>KV</span>
          {showHints && <KeyHint>K</KeyHint>}
        </ButtonWithTooltip>

        <Button
          size={btnSize}
          color="secondary"
          iconLeading={EyeOff}
          aria-pressed={state.black}
          onPressStart={headerPressStart}
          onPress={headerPress(() => onAction({ type: 'toggleBlack' }))}
          className={cx(
            state.black &&
              'bg-utility-gray-100 text-primary ring-border-primary hover:bg-utility-gray-200 hover:text-primary *:data-icon:text-primary'
          )}
        >
          <span>Black</span>
          {showHints && <KeyHint>B</KeyHint>}
        </Button>
      </div>

      {soundLocked && !narrowSound ? (
        // PowerPoint plays the sound itself and Bridgecast cannot set it (macOS): show only the reason.
        // The note wraps its words beside the controls; it is never cut off.
        <div
          className={cx(
            'tsound flex min-w-0 flex-1 basis-64 items-center justify-end whitespace-normal',
            tight ? 'gap-1.5 text-xs' : 'gap-2 text-sm'
          )}
        >
          <VolumeX className="size-4 flex-none text-fg-quaternary" aria-hidden="true" />
          <p className="min-w-0 text-pretty text-tertiary" data-testid="live-sound-note">
            {pptSoundNote(navigator.platform)}
          </p>
        </div>
      ) : narrowSound ? (
        <div className="tsound ml-auto flex flex-none items-center">
          <OverlayPopover
            ariaLabel="Sound"
            testId="transport-sound-popover"
            placement="top end"
            trigger={
              <ButtonWithTooltip
                size={btnSize}
                color="secondary"
                iconLeading={soundLocked || muted ? VolumeX : VolumeMax}
                aria-label="Sound"
                tooltip={!soundLocked && muted ? 'Sound (muted)' : 'Sound'}
                data-testid="transport-sound-trigger"
                onPressStart={headerPressStart}
                className={cx(
                  !soundLocked &&
                    muted === true &&
                    'bg-utility-error-50 text-utility-error-700 ring-utility-error-300 hover:bg-utility-error-100 hover:text-utility-error-700 *:data-icon:text-utility-error-600'
                )}
              />
            }
          >
            {soundLocked ? (
              <p
                className="w-56 text-sm text-pretty whitespace-normal text-tertiary"
                data-testid="live-sound-note"
              >
                {pptSoundNote(navigator.platform)}
              </p>
            ) : (
              <div className="flex flex-col gap-3">
                <div className="flex items-center justify-between gap-3">
                  <span className="text-xs font-semibold text-tertiary">Program sound</span>
                  <div className="flex items-center gap-1.5">
                    <AudioMeter sound={sound} muted={muted === true} />
                    {monitorBtn}
                    {muteBtn}
                  </div>
                </div>
                <div className="border-t border-secondary pt-2.5">{deckSound}</div>
              </div>
            )}
          </OverlayPopover>
        </div>
      ) : (
        <>
          <div
            className={cx(
              // The last control is a ghost icon: pulled out so its glyph lines up with the zoom group.
              'tsound -mr-2.5 ml-auto flex flex-none items-center',
              tight ? 'gap-1' : 'gap-2'
            )}
          >
            <span
              className={cx('h-5 w-px flex-none bg-border-secondary', !tight && 'mx-0.5')}
              aria-hidden="true"
            />
            <AudioMeter sound={sound} muted={muted === true} />
            {deckSound}
            {monitorBtn}
            {muteBtn}
          </div>
        </>
      )}

      <AnimatePresence>
        {toast && state.black && (
          <MotionDiv
            key="black-toast"
            {...TOAST}
            role="status"
            aria-live="polite"
            data-testid="black-toast"
            className="fixed z-40 flex items-center gap-3 rounded-xl bg-primary_alt px-3.5 py-2 text-xs font-medium text-primary shadow-lg ring-1 ring-secondary_alt"
            style={{
              position: 'absolute',
              left: '50%',
              x: '-50%',
              bottom: 'calc(100% + var(--meta-h) + 16px)'
            }}
          >
            <span>Black on air. The audience sees black.</span>
            <Button
              size="xs"
              color="secondary"
              onPressStart={headerPressStart}
              onPress={headerPress(() => {
                setToast(false)
                onAction({ type: 'toggleBlack' })
              })}
            >
              <span>Undo</span>
              <KeyHint>B</KeyHint>
            </Button>
          </MotionDiv>
        )}
      </AnimatePresence>
    </div>
  )
}
