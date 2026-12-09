import { useCallback, useEffect, useRef, useState, type RefObject } from 'react'
import { MousePointerClick, Pause, TriangleAlert } from 'lucide-react'
import type { DeckMeta } from '../../../shared/types'
import { zoomApplies, type Action, type ProgramState } from '../../../shared/program'
import type { PrepareInput } from '../../../shared/web'
import { errorMessage, INTERACTING_TEXT, outputSource, tally } from '../model'
import { listenOperatorWindows } from '../operator-windows'
import { claimKeys, useWebInteract, type WebInteractHandlers } from '../use-web-interact'
import { zoomTransform } from '../../../shared/zoom'
import { useMonitorZoom } from '../use-monitor-zoom'
import { useInstantZoom } from '../use-instant-zoom'
import { EndCard } from './Slide'
import { StatusTag } from './StatusTag'
import { SlideLayers, type StreamOptions } from './SlideLayers'
import { ZoomControls } from './ZoomControls'
import { TransportBar } from './TransportBar'
import type { LiveDeckTarget } from './live-deck-sound'
import type { DeckAudio } from '../../../shared/audio-levels'
import { MediaBar } from './MediaBar'
import { audienceNote, standbyCard } from './program-copy'
import { useIdlePointer } from '../use-idle-pointer'
import type { MonitorSound } from '../use-monitor-sound'

/**
 * The Program column: title row with the state tag, the monitor, one meta line and the
 * transport bar.
 * The monitor shows exactly what is on the output (`outputSource`: the shown slide,
 * the KV, or black), not the operator position, in a frame with the canvas aspect.
 */
export function Program({
  state,
  deck,
  emptyHint = 'Drag .pptx, .ppt, .pdf, or video files into this window.',
  posterVersion = 0,
  stream,
  stepLabel = null,
  nextLabel = null,
  canPrev,
  canNext,
  canFreeze,
  freezeHint = null,
  airEventName = null,
  muted,
  onToggleMute,
  sound,
  monitorOn,
  onToggleMonitor,
  liveSound,
  liveDeckName,
  onSetLiveSound,
  onAction
}: {
  state: ProgramState
  deck: DeckMeta | null
  /** Second line of the empty monitor (e.g. a different hint while no event exists). */
  emptyHint?: string
  /** Version of the live web deck's snapshot (reloads the poster when it is rewritten). */
  posterVersion?: number
  /** How the monitor captures a live web page (30 fps; its sound feeds the meter and Monitor). */
  stream?: StreamOptions
  /** 'Slide 4 · step 2/3' for a live native slide with steps. */
  stepLabel?: string | null
  /** 'Next: slide 4' while Next takes a slide; null otherwise. */
  nextLabel?: string | null
  canPrev: boolean
  canNext: boolean
  canFreeze: boolean
  freezeHint?: string | null
  /** Name of the event on air while it is not the current one; null otherwise. */
  airEventName?: string | null
  /** Output sound muted; null while the settings load. */
  muted: boolean | null
  onToggleMute(): void
  /** This window's sound: the meter's source and, when no output plays, the speakers. */
  sound: MonitorSound
  /** Monitor setting; null while the settings load. */
  monitorOn: boolean | null
  onToggleMonitor(): void
  /** Sound of the deck on air, for the transport bar. */
  liveSound: LiveDeckTarget | null
  liveDeckName: string | null
  onSetLiveSound(target: LiveDeckTarget, audio: DeckAudio): Promise<unknown> | void
  onAction(a: Action): void
}): React.JSX.Element {
  const t = tally(state)
  const shown = state.shown
  const media = outputSource(state, posterVersion)
  const liveWeb = shown?.web?.deckId ?? null
  // Only the live slide zooms; the KV and STANDBY stay whole (and the controls rest).
  const zoomOn = zoomApplies(state)
  // A take (the reducer resets the zoom with it) or the KV changes the zoom without motion.
  const zoomCut = useInstantZoom(state.take, zoomOn)
  const screen = useRef<HTMLDivElement>(null)
  const zoom = useRef<HTMLDivElement>(null)
  const capture = useRef<HTMLDivElement>(null)
  const monitor = useMonitorInteract(liveWeb, state.frozen, zoom, screen, capture)
  useMonitorZoom(screen, zoomOn && !monitor.on, state.zoom, onAction)
  // The pointer over the picture rests out of the way (moving shows it again).
  const pointer = useIdlePointer()
  return (
    <div className="program" data-state={t} data-testid="program">
      <div className="ptitle">
        {/* HOLD: the live web page lost its connection (own shape and word). */}
        {state.webHold && shown?.web && (t === 'live' || t === 'frozen') && (
          <span className="tally t-hold" data-testid="tally-hold">
            <Pause size={14} fill="currentColor" />
            HOLD
          </span>
        )}
        <StatusTag
          kind={t === 'idle' ? 'standby' : t}
          variant={t === 'live' ? 'icon' : 'word'}
          data-testid="tally"
        />
        {liveWeb && (
          <button
            type="button"
            className="pgm-interact-btn"
            aria-pressed={monitor.on}
            title={
              monitor.on
                ? 'Interact is on: your clicks reach the audience. Esc stops.'
                : 'Turn on Interact to click, scroll and type in the live page.'
            }
            onClick={() => (monitor.on ? monitor.stop() : monitor.start())}
          >
            <MousePointerClick
              size={16}
              fill={monitor.on ? 'currentColor' : 'none'}
              strokeWidth={2.25}
              aria-hidden="true"
            />
            Interact
          </button>
        )}
        <h2 className="where">
          <span className="nm" title={deck?.name}>
            {deck?.name ?? 'Program'}
          </span>
          {deck && <span className="sub"> / Program</span>}
          {deck && airEventName && (
            <span className="sub air" title={airEventName}>
              {' '}
              · {airEventName}
            </span>
          )}
        </h2>
      </div>
      <div className="pgm-monitor">
        <div className="pgm-view" onPointerMove={pointer.poke}>
          <div
            className="pgm-stack"
            style={
              {
                '--cw': state.canvas.width,
                '--ch': state.canvas.height
              } as React.CSSProperties
            }
          >
            <div
              ref={screen}
              className="screen"
              data-black={state.black}
              data-transition={state.transition}
              data-interact={String(monitor.on)}
              data-zoomed={zoomOn && state.zoom.scale > 1}
              style={{ cursor: pointer.hidden ? 'none' : undefined }}
            >
              <div
                ref={zoom}
                className="zoom-layer"
                data-testid="monitor-zoom"
                data-zoom={state.zoom.scale.toFixed(2)}
                data-instant={zoomCut}
                style={{ transform: zoomOn ? zoomTransform(state.zoom) : 'none' }}
              >
                {shown || media ? (
                  <SlideLayers
                    media={media}
                    fade={state.transition === 'fade'}
                    // Never muted at the element: the gain stage (mute, volume, who plays) decides.
                    muted={false}
                    audio={sound.out}
                    layerClass="slide pgm-layer"
                    stream={stream}
                    imgAttrs={(_key, url) => ({
                      alt:
                        url === state.kvUrl
                          ? 'KV on Program'
                          : `Slide ${(shown?.index ?? 0) + 1} on Program`
                    })}
                  />
                ) : (
                  <EndCard {...standbyCard(deck, state.index, emptyHint)} />
                )}
              </div>
              <div className="shade" />
              {/* Operator monitor only: not live, so a word in the frame (never on the output). */}
              {(t === 'frozen' || t === 'black' || t === 'kv') && (
                <span className="screen-state" aria-hidden="true">
                  <StatusTag kind={t} size="sm" />
                </span>
              )}
              {/* Interact: the live page's input comes from here, mapped onto the picture. */}
              {monitor.on && (
                <div
                  ref={capture}
                  className="pgm-capture"
                  tabIndex={0}
                  role="application"
                  aria-label={INTERACTING_TEXT}
                  onMouseDown={monitor.input.onMouse}
                  onMouseUp={monitor.input.onMouse}
                  onMouseMove={monitor.input.onMouse}
                  onMouseLeave={monitor.input.onMouseLeave}
                  onWheel={monitor.input.onWheel}
                  onKeyDown={monitor.onCaptureKey}
                  onKeyUp={monitor.onCaptureKey}
                  onContextMenu={(e) => e.preventDefault()}
                />
              )}
            </div>
          </div>
        </div>
        <ZoomControls zoom={state.zoom} disabled={!zoomOn} onAction={onAction} />
      </div>
      {monitor.on && (
        <p className="pgm-interacting" role="status">
          <MousePointerClick size={16} fill="currentColor" aria-hidden="true" />
          {INTERACTING_TEXT}
        </p>
      )}
      {monitor.note && (
        <p className="pgm-interact-note" role="alert">
          <TriangleAlert size={16} strokeWidth={2.25} aria-hidden="true" />
          {monitor.note}
        </p>
      )}
      {/* Priority order: what the audience sees first, the canvas size last; what does not fit wraps out of sight. */}
      <div className="pgm-meta">
        <span className="note">{audienceNote(state, t, deck?.source === 'web')}</span>
        {stepLabel && (
          <span className="stp" data-testid="step-label">
            {stepLabel}
          </span>
        )}
        {nextLabel && <span data-testid="next-label">{nextLabel}</span>}
        <span>Transition: {state.transition === 'fade' ? 'Fade' : 'Cut'}</span>
        <span className="mono">
          {state.canvas.width} × {state.canvas.height}
        </span>
      </div>
      {state.media && <MediaBar clock={state.media} onAction={onAction} />}
      <TransportBar
        state={state}
        deck={deck}
        canPrev={canPrev}
        canNext={canNext}
        canFreeze={canFreeze}
        freezeHint={freezeHint}
        muted={muted}
        onToggleMute={onToggleMute}
        sound={sound}
        monitor={monitorOn}
        onToggleMonitor={onToggleMonitor}
        liveSound={liveSound}
        liveDeckName={liveDeckName}
        onSetLiveSound={onSetLiveSound}
        onAction={onAction}
      />
    </div>
  )
}

/**
 * Interact on the operator monitor: while it is on, the live web page takes the pointer,
 * wheel and keys from the picture, and the app shortcuts stand aside. Turning it on asks
 * main (the page must be on air). It goes off by itself when the live page changes or
 * leaves air, on Esc, and when main refuses an input; main drops its own switch in the
 * same cases.
 */
interface MonitorInteract {
  on: boolean
  note: string | null
  start: () => void
  stop: () => void
  input: WebInteractHandlers
  onCaptureKey: (e: React.KeyboardEvent) => void
}

function useMonitorInteract(
  liveWeb: string | null,
  frozen: boolean,
  /** The drawn page (the zoom layer): pointer positions map against it. */
  page: RefObject<HTMLDivElement | null>,
  /** What is seen of it (the monitor screen): inside/outside tests and edge clamps. */
  screen: RefObject<HTMLDivElement | null>,
  capture: RefObject<HTMLDivElement | null>
): MonitorInteract {
  const [on, setOn] = useState(false)
  const [note, setNote] = useState<string | null>(null)
  const [onFor, setOnFor] = useState(liveWeb)
  // The live page changed or left air: Interact goes with it, during this render.
  if (onFor !== liveWeb) {
    setOnFor(liveWeb)
    if (on) setOn(false)
  }
  // Main refuses input once the page is not on air any more: Interact goes off and says so.
  const send = useCallback(
    (input: PrepareInput): void => {
      if (!liveWeb) return
      window.api.webInput(liveWeb, input).then(
        (ok) => {
          if (ok) return
          setOn(false)
          setNote('Interact stopped: the page is no longer on air.')
        },
        (e: unknown) => setNote(errorMessage(e))
      )
    },
    [liveWeb]
  )
  const input = useWebInteract({ active: on, page, bounds: screen, send })
  const { release } = input
  const stop = useCallback((): void => {
    release()
    setOn(false)
    setNote(null)
    if (liveWeb) {
      window.api.setWebInteract(liveWeb, false).catch((e: unknown) => setNote(errorMessage(e)))
    }
  }, [liveWeb, release])
  const start = (): void => {
    if (!liveWeb) return
    window.api.setWebInteract(liveWeb, true).then(
      () => {
        setOn(true)
        setNote(null)
      },
      (e: unknown) => setNote(errorMessage(e))
    )
  }
  // While on: the keys go to the picture (Space must not press the Interact button, and the
  // shortcuts stand aside), and Esc stops it from anywhere in the window.
  useEffect(() => {
    if (!on) return
    const releaseKeys = claimKeys()
    const onKey = (e: KeyboardEvent): void => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      stop()
    }
    const offKey = listenOperatorWindows('keydown', onKey)
    capture.current?.focus()
    return () => {
      offKey()
      releaseKeys()
    }
  }, [on, stop, capture])
  // Unfreezing turns Interact off, as in Prepare: a click that reaches the audience after
  // Unfreeze is a new, deliberate press.
  const frozenBefore = useRef(frozen)
  useEffect(() => {
    const was = frozenBefore.current
    frozenBefore.current = frozen
    if (was && !frozen && on) stop()
  }, [frozen, on, stop])
  // Esc stops Interact (the window listener above); it does not reach the page.
  const onCaptureKey = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') return
    input.onKey(e)
  }
  return { on, note, start, stop, input, onCaptureKey }
}
