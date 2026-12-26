import { useCallback, useEffect, useRef, useState, type ReactNode, type RefObject } from 'react'
import type { DeckAudio } from '../../../shared/audio-levels'
import { zoomApplies, type Action, type ProgramState } from '../../../shared/program'
import type { DeckMeta } from '../../../shared/types'
import type { PrepareInput } from '../../../shared/web'
import { isZoomed, viewRect, zoomTransform } from '../../../shared/zoom'
import { errorMessage, INTERACTING_TEXT, outputSource, tally } from '../model'
import { listenOperatorWindows } from '../operator-windows'
import { useDensity } from '../use-density'
import { useIdlePointer } from '../use-idle-pointer'
import { useInstantZoom } from '../use-instant-zoom'
import type { MonitorSound } from '../use-monitor-sound'
import { useMonitorZoom } from '../use-monitor-zoom'
import { claimKeys, useWebInteract, type WebInteractHandlers } from '../use-web-interact'
import { AlertTriangle, CursorClick01 } from './icons'
import type { LiveDeckTarget } from './live-deck-sound'
import { MediaBar } from './MediaBar'
import { audienceNote, PICTURE_LATE_MS, standbyCard, takenPictures } from './program-copy'
import { EndCard } from './Slide'
import { SlideLayers, type StreamOptions } from './SlideLayers'
import { TransportBar } from './TransportBar'
import { useWarmSlides } from '../warm'
import { useOutputsBehind } from '../on-screen'
import { headerPress, headerPressStart } from './ui-v2/bridgecast/header-press'
import { ButtonWithTooltip } from './ui-v2/button-with-tooltip'
import { cx } from './ui-v2/cx'
import { Alert, BANNER_PLACE } from './ui-v2/patterns/alert'
import { StatusBadge } from './ui-v2/status-badge'
import { ZoomControls } from './ZoomControls'
import { ProgramZoomMinimap } from './ui-v2/bridgecast/program-zoom-toolbar'
import { LiveView, PreviewPicture, type LiveViewProps } from './PreviewViews'
import { previewNote, type PreviewPosition } from '../preview'

/**
 * The Program column: title row with the state tag, the monitor fitted to its canvas
 * and zoom overlay toolbar, one meta line, optional media bar, and the transport bar.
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
  pptSound,
  onToggleMonitor,
  liveSound,
  liveDeckName,
  onSetLiveSound,
  onAction,
  notices = null,
  preview = null
}: {
  /** Set while the Preview switch is on. */
  preview?: {
    deck: DeckMeta
    position: PreviewPosition
    version: number
    transport: NonNullable<React.ComponentProps<typeof TransportBar>['preview']>
    /** The running show, when Info is not on screen to show it. */
    corner: LiveViewProps | null
  } | null
  /** Stage notices (warnings, errors), shown inside the frame under the title row. */
  notices?: ReactNode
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
  pptSound: boolean
  onToggleMonitor(): void
  /** Sound of the deck on air, for the transport bar. */
  liveSound: LiveDeckTarget | null
  liveDeckName: string | null
  onSetLiveSound(target: LiveDeckTarget, audio: DeckAudio): Promise<unknown> | void
  onAction(a: Action): void
}): React.JSX.Element {
  const compact = useDensity() === 'compact'
  const t = tally(state)
  const shown = state.shown
  const media = outputSource(state, posterVersion)
  useWarmSlides(state, (id) => (id === shown?.deckId ? posterVersion : 0))
  // The label follows the picture: which still is on this monitor, against the one taken.
  const wanted = takenPictures(media)
  const wantedKey = wanted[0] ?? null
  const [seen, setSeen] = useState<string | null>(null)
  const outputsLate = useOutputsBehind(wanted)
  const pending =
    t === 'live' && wantedKey !== null && (!wanted.includes(seen ?? '') || outputsLate)
  // The slide the audience was last known to see (null: a stream, or nothing yet).
  const [aired, setAired] = useState<number | null>(null)
  const onAir = wantedKey === null ? null : (shown?.index ?? 0)
  if (t === 'live' && !pending && aired !== onAir) setAired(onAir)
  const [late, setLate] = useState<string | null>(null)
  useEffect(() => {
    if (!pending) return
    const timer = setTimeout(() => setLate(wantedKey), PICTURE_LATE_MS)
    return () => clearTimeout(timer)
  }, [pending, wantedKey])
  const liveWeb = shown?.web?.deckId ?? null
  // Only the live slide zooms; the KV and STANDBY stay whole (and the controls rest).
  const zoomOn = zoomApplies(state)
  const zoomed = zoomOn && isZoomed(state.zoom)
  const { x, y, w: width, h: height } = viewRect(state.zoom)
  const zoomRect = { x, y, width, height }
  // A take (the reducer resets the zoom with it) or the KV changes the zoom without motion.
  const zoomCut = useInstantZoom(state.take, zoomOn)
  const screen = useRef<HTMLDivElement>(null)
  const zoom = useRef<HTMLDivElement>(null)
  const capture = useRef<HTMLDivElement>(null)
  const monitor = useMonitorInteract(liveWeb, state.frozen, zoom, screen, capture)
  useMonitorZoom(screen, zoomOn && !monitor.on && !preview, state.zoom, onAction)
  // Interact belongs to the live picture, which Preview covers.
  const previewing = preview !== null
  const { on: interacting, stop: stopInteract } = monitor
  useEffect(() => {
    if (previewing && interacting) stopInteract()
  }, [previewing, interacting, stopInteract])
  const note = preview && previewNote(preview.deck, preview.position.index)
  // The pointer over the picture rests out of the way (moving shows it again).
  const pointer = useIdlePointer()
  const standby = standbyCard(deck, state.index, emptyHint)
  const [slideError, setSlideError] = useState<string | null>(null)
  const hasStage = Boolean(shown || media)
  const [hadStage, setHadStage] = useState(hasStage)
  if (hadStage !== hasStage) {
    setHadStage(hasStage)
    if (!hasStage && slideError) setSlideError(null)
  }

  return (
    <div
      className="program flex min-h-0 flex-1 flex-col overflow-hidden bg-primary_alt"
      data-state={t}
      data-preview={preview ? '' : undefined}
      data-testid="program"
    >
      <div
        className={cx(
          'ptitle flex h-12 flex-none items-center gap-3 border-b border-secondary',
          compact ? 'pr-2 pl-3' : 'pr-3 pl-4'
        )}
      >
        {/* HOLD: the live web page lost its connection (own shape and word). */}
        {state.webHold && shown?.web && (t === 'live' || t === 'frozen') && (
          <span className="shrink-0" data-testid="tally-hold">
            <StatusBadge status="hold" size={compact ? 'sm' : 'md'} />
          </span>
        )}
        {preview ? (
          <span className="shrink-0" data-testid="preview-chip">
            <StatusBadge status="preview" size={compact ? 'sm' : 'md'} />
          </span>
        ) : (
          <span className="shrink-0" data-testid="tally">
            <StatusBadge status={t === 'idle' ? 'standby' : t} size={compact ? 'sm' : 'md'} />
          </span>
        )}
        <h2 className="where flex min-w-0 flex-1 items-baseline overflow-hidden text-md font-semibold whitespace-nowrap text-primary">
          <span className="nm min-w-0 shrink truncate" title={(preview?.deck ?? deck)?.name}>
            {(preview?.deck ?? deck)?.name ?? 'Program'}
          </span>
          {(preview || deck) && (
            <span className="sub flex-none font-normal whitespace-pre text-tertiary">
              {preview ? ' / Preview' : ' / Program'}
            </span>
          )}
          {!preview && deck && airEventName && (
            <span
              className="sub air min-w-0 truncate font-normal text-tertiary"
              title={airEventName}
            >
              {' '}
              · {airEventName}
            </span>
          )}
        </h2>
        {liveWeb && !preview && (
          <ButtonWithTooltip
            size="xs"
            color={monitor.on ? 'primary' : 'secondary'}
            iconLeading={CursorClick01}
            aria-pressed={monitor.on}
            tooltip={
              monitor.on
                ? 'Interact is on: your clicks reach the audience. Esc stops.'
                : 'Turn on Interact to click, scroll and type in the live page.'
            }
            className="pgm-interact-btn shrink-0"
            onPressStart={headerPressStart}
            onPress={headerPress(() => (monitor.on ? monitor.stop() : monitor.start()))}
          >
            Interact
          </ButtonWithTooltip>
        )}
      </div>

      <div className={cx('pgm-notices flex flex-none flex-col', compact ? 'px-3' : 'px-4')}>
        {notices}
        {slideError && (
          <Alert
            tone="warning"
            className={BANNER_PLACE}
            data-testid="slide-load-error"
            icon={AlertTriangle}
            title={slideError}
            onDismiss={() => setSlideError(null)}
            dismissLabel="Dismiss notice"
          />
        )}
      </div>

      {/* Takes the spare height, so the rows below sit at the bottom of the dock. */}
      <div className="flex min-h-0 flex-1 flex-col justify-center">
        <div
          className={cx(
            'pgm-monitor relative min-h-0 flex-initial',
            compact ? 'px-3 pt-3' : 'px-4 pt-4'
          )}
        >
          <div
            className="pgm-view group/monitor relative mx-auto flex min-h-0 items-center justify-center overflow-hidden rounded-lg"
            data-monitor="1"
            onPointerMove={pointer.poke}
            // --cw / --ch: the canvas size; the view's box takes its ratio.
            style={
              {
                '--cw': state.canvas.width,
                '--ch': state.canvas.height
              } as React.CSSProperties
            }
          >
            <div className="pgm-stack">
              <div
                ref={screen}
                className="screen"
                data-black={state.black}
                data-transition={state.transition}
                data-interact={String(monitor.on)}
                data-zoomed={zoomed}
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
                      zoom={zoomOn ? state.zoom : undefined}
                      onLoadError={setSlideError}
                      onShown={(_key, m) => {
                        if (m && wanted.includes(m.url)) setSeen(m.url)
                      }}
                      fallback={<EndCard title={standby.title} sub={standby.sub} />}
                      imgAttrs={(_key, url) => ({
                        alt:
                          url === state.kvUrl
                            ? 'Key visual on Program'
                            : `Slide ${(shown?.index ?? 0) + 1} on Program`
                      })}
                    />
                  ) : (
                    <EndCard title={standby.title} sub={standby.sub} />
                  )}
                </div>
                <div className="shade" />
                {/* Operator monitor only: not live, so a word in the frame (never on the output). */}
                {(t === 'frozen' || t === 'black' || t === 'kv') && (
                  <span
                    className={cx(
                      'screen-state pointer-events-none absolute top-2 z-10',
                      zoomed ? 'right-2' : 'left-2'
                    )}
                    aria-hidden="true"
                  >
                    <StatusBadge status={t} size="sm" />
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
              {preview && (
                <PreviewPicture
                  deck={preview.deck}
                  position={preview.position}
                  version={preview.version}
                  onAir={
                    tally(state) === 'live' &&
                    state.shown?.deckId === preview.deck.id &&
                    state.shown.file === preview.position.file
                  }
                />
              )}
            </div>
            {zoomed && !preview && (
              <ProgramZoomMinimap viewportRect={zoomRect} className="absolute top-2 left-2 z-10" />
            )}
          </div>
          {preview?.corner && <LiveView {...preview.corner} compact />}
        </div>
      </div>
      {monitor.on && (
        <p
          className={cx(
            'pgm-interacting flex flex-none items-center gap-2 bg-utility-brand-50 py-1.5 text-xs font-medium text-utility-brand-700',
            compact ? 'px-3' : 'px-4'
          )}
          role="status"
        >
          <CursorClick01 className="size-4 shrink-0 text-utility-brand-600" aria-hidden="true" />
          {INTERACTING_TEXT}
        </p>
      )}
      {monitor.note && (
        <p
          className={cx(
            'pgm-interact-note flex flex-none items-center gap-2 bg-utility-warning-50 py-1.5 text-xs font-medium text-utility-warning-700',
            compact ? 'px-3' : 'px-4'
          )}
          role="alert"
        >
          <AlertTriangle className="size-4 shrink-0 text-utility-warning-600" aria-hidden="true" />
          {monitor.note}
        </p>
      )}

      {/* Status row: the texts on the left (priority order: what the audience sees first, the canvas
          size last; what does not fit wraps out of sight), the zoom group fixed at the right. */}
      {note && (
        <p
          className={cx('m-0 flex-none text-xs text-tertiary', compact ? 'px-3 pt-2' : 'px-4 pt-3')}
          data-testid="preview-note"
        >
          {note}
        </p>
      )}
      <div
        className={cx(
          'pgm-meta flex flex-none items-center gap-3 text-xs whitespace-nowrap text-tertiary tabular-nums',
          compact ? 'px-3 pt-2' : 'px-4 pt-3',
          // The video player has its own line on top: the zoom group keeps the same space below.
          state.media && (compact ? 'pb-2' : 'pb-3'),
          preview && 'hidden'
        )}
      >
        <div className="pgm-status flex h-5 min-w-0 flex-1 flex-wrap gap-x-3 overflow-hidden">
          <span className="note">
            {audienceNote(
              state,
              t,
              deck?.source === 'web',
              pending ? { index: aired, late: late === wantedKey } : undefined
            )}
          </span>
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
        <ZoomControls zoom={state.zoom} disabled={!zoomOn} onAction={onAction} />
      </div>

      {state.media && !preview && <MediaBar clock={state.media} onAction={onAction} />}

      <TransportBar
        state={state}
        deck={preview ? preview.deck : deck}
        preview={preview?.transport}
        canPrev={canPrev}
        canNext={canNext}
        canFreeze={canFreeze}
        freezeHint={freezeHint}
        muted={muted}
        onToggleMute={onToggleMute}
        sound={sound}
        monitor={monitorOn}
        pptSound={pptSound}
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
