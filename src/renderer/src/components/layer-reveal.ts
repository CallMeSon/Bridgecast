import type { LayerSpec } from './layers'

/** Crossfade length for a 'fade' transition (spec: 250 ms); the CSS animations match. */
export const FADE_MS = 250

/** Delay after cut/fade before layers underneath are dropped. */
export const COVER_CUT_MS = 50
export const COVER_FADE_MS = FADE_MS + COVER_CUT_MS

export const SLIDE_LOAD_ERROR_KEPT =
  'This slide could not be shown. Keeping the previous picture. Choose another slide or re-import the deck.'
export const SLIDE_LOAD_ERROR =
  'This slide could not be shown. Choose another slide or re-import the deck.'

export interface Layer {
  key: number
  /** null = black (no image). */
  spec: LayerSpec | null
  fade: boolean
  /** Its first frame is ready (image decoded, video loaded), so it can go on screen without a black frame. */
  ready: boolean
  /** A video that failed to load or play: the layer shows its poster instead. */
  failed?: boolean
  /** A slow video on screen with its still (the element's poster) while it loads. */
  standin?: boolean
}

/** What a layer actually puts on screen (a failed video shows its poster image). */
export type ShownMedia = { kind: 'image' | 'video'; url: string } | null

export const shownOf = (l: Layer): ShownMedia =>
  !l.spec
    ? null
    : l.spec.kind === 'stream'
      ? { kind: 'video', url: l.spec.poster ?? l.spec.url }
      : l.spec.kind === 'video' && !l.failed
        ? { kind: 'video', url: l.spec.url }
        : { kind: 'image', url: l.spec.poster ?? l.spec.url }

export interface PendingSettle {
  key: number
  spec: LayerSpec | null
  at: number
}

export interface LayerRevealState {
  readonly layers: readonly Layer[]
  readonly seq: number
  /** Id of the newest requested layer (undefined before the first one; null = black). */
  readonly topId: string | null | undefined
  /** Current operator warning message, or null when clear. */
  readonly warning: string | null
  /** Scheduled layer-cover completions; driven by caller timers via `fadeDone`. */
  readonly settles: readonly PendingSettle[]
}

export type LayerRevealEvent =
  | { type: 'add'; spec: LayerSpec | null; fade: boolean; now: number }
  | { type: 'ready'; key: number; now: number }
  | { type: 'standin'; key: number; now: number }
  | { type: 'presented'; key: number; now: number }
  | { type: 'videoFailed'; key: number }
  | { type: 'failed'; key: number }
  | { type: 'remove'; key: number }
  | { type: 'fadeDone'; now: number }

export interface LayerRevealStep {
  readonly state: LayerRevealState
  /** Keys removed from `state.layers` by this step. */
  readonly dropped: readonly number[]
  /** True when `state.layers` changed and the view should re-render. */
  readonly changed: boolean
  /** Operator warning notification: string = warn, null = clear, undefined = unchanged. */
  readonly warning?: string | null
  /** `onShown` callbacks to fire now. */
  readonly shown: readonly { key: number; media: ShownMedia }[]
  /** `onSettled` callbacks to fire now. */
  readonly settled: readonly (LayerSpec | null)[]
  /** Ready video layer whose playback must start now (caller calls `presented` after first frame). */
  readonly startVideo?: Layer
  /** Ready video layer whose clock updated in place (caller calls `syncMedia`). */
  readonly syncVideo?: Layer
  /** Video layer that failed and needs its <video> element detached and removed. */
  readonly releaseVideo?: number
}

export function initialLayerReveal(): LayerRevealState {
  return { layers: [], seq: 0, topId: undefined, warning: null, settles: [] }
}

export function nextSettleAt(state: LayerRevealState): number | null {
  if (state.settles.length === 0) return null
  let min = state.settles[0].at
  for (let i = 1; i < state.settles.length; i++) {
    if (state.settles[i].at < min) min = state.settles[i].at
  }
  return min
}

export function hasReadyLayer(layers: readonly Layer[]): boolean {
  return layers.some((l) => l.ready)
}

const noop = (state: LayerRevealState): LayerRevealStep => ({
  state,
  dropped: [],
  changed: false,
  shown: [],
  settled: []
})

function revealLayer(state: LayerRevealState, key: number, now: number): LayerRevealStep {
  const ls = state.layers
  const i = ls.findIndex((l) => l.key === key)
  if (i < 0 || ls[i].ready) return noop(state)

  // Keep only the newest visible layer underneath (the one to fade from);
  // older or superseded pending layers below are dropped.
  const below = ls.slice(0, i).filter((l) => l.ready)
  const prev = below[below.length - 1]
  const layer: Layer = { ...ls[i], ready: true }
  const layers: Layer[] = [...(prev ? [{ ...prev, fade: false }] : []), layer, ...ls.slice(i + 1)]
  const keep = new Set(layers.map((l) => l.key))
  const dropped = ls.filter((l) => !keep.has(l.key)).map((l) => l.key)
  const settles = state.settles.filter((s) => keep.has(s.key))

  if (layer.spec?.kind === 'video' && !layer.failed && !layer.standin) {
    return {
      state: { ...state, layers, warning: null, settles },
      dropped,
      changed: true,
      warning: null,
      shown: [],
      settled: [],
      startVideo: layer
    }
  }

  const at = now + (layer.fade ? COVER_FADE_MS : COVER_CUT_MS)
  return {
    state: {
      ...state,
      layers,
      warning: null,
      settles: [...settles, { key: layer.key, spec: layer.spec, at }]
    },
    dropped,
    changed: true,
    warning: null,
    shown: [{ key: layer.key, media: shownOf(layer) }],
    settled: []
  }
}

/**
 * Pure transition for the stacked slide layers rule: a good picture stays on screen
 * until the next layer covers it, and a failed layer keeps the last good picture (or
 * still reports ready when no earlier picture exists so output windows never stay hidden).
 */
export function stepLayerReveal(state: LayerRevealState, event: LayerRevealEvent): LayerRevealStep {
  switch (event.type) {
    case 'add': {
      const { spec, fade, now } = event
      const id = spec?.id ?? null
      if (id === state.topId) {
        const ls = state.layers
        const i = ls.map((l) => l.spec?.id ?? null).lastIndexOf(id)
        const at = i >= 0 ? ls[i].spec : null
        if (
          spec &&
          at &&
          (at.fit !== spec.fit ||
            at.poster !== spec.poster ||
            at.paused !== spec.paused ||
            JSON.stringify(at.clock) !== JSON.stringify(spec.clock))
        ) {
          const nextSpec: LayerSpec = {
            ...at,
            fit: spec.fit,
            poster: spec.poster,
            paused: spec.paused,
            clock: spec.clock
          }
          const updated: Layer = { ...ls[i], spec: nextSpec }
          const layers = ls.map((l, j) => (j === i ? updated : l))
          const settles = state.settles.map((s) =>
            s.key === updated.key ? { ...s, spec: nextSpec } : s
          )
          const syncVideo = spec.clock && updated.ready && !updated.failed ? updated : undefined
          return {
            state: { ...state, layers, settles },
            dropped: [],
            changed: true,
            shown: [],
            settled: [],
            ...(syncVideo ? { syncVideo } : {})
          }
        }
        return noop(state)
      }

      const first = state.topId === undefined
      const key = state.seq + 1
      const kept = state.layers.filter((l) => l.ready)
      const dropped = state.layers.filter((l) => !l.ready).map((l) => l.key)
      const droppedSet = new Set(dropped)
      const addedState: LayerRevealState = {
        ...state,
        layers: [...kept, { key, spec, fade: fade && !first, ready: false }],
        seq: key,
        topId: id,
        settles: state.settles.filter((s) => !droppedSet.has(s.key))
      }
      if (spec === null) {
        const revealed = revealLayer(addedState, key, now)
        return {
          ...revealed,
          dropped: [...dropped, ...revealed.dropped]
        }
      }
      return {
        state: addedState,
        dropped,
        changed: true,
        shown: [],
        settled: []
      }
    }

    case 'ready': {
      const l = state.layers.find((x) => x.key === event.key)
      if (!l?.standin || l.failed) return revealLayer(state, event.key, event.now)
      // A newer slide is coming: a superseded video never starts (and never sounds).
      if (state.layers.at(-1) !== l) return noop(state)
      // Already on screen with its still: only the video is left to start.
      const video: Layer = { ...l, standin: false }
      return {
        state: { ...state, layers: state.layers.map((x) => (x === l ? video : x)) },
        dropped: [],
        changed: true,
        shown: [],
        settled: [],
        startVideo: video
      }
    }

    case 'standin': {
      const l = state.layers.find((x) => x.key === event.key)
      if (!l || l.ready || l.failed || l.spec?.kind !== 'video') return noop(state)
      const layers = state.layers.map((x) => (x === l ? { ...l, standin: true } : x))
      return revealLayer({ ...state, layers }, event.key, event.now)
    }

    case 'presented': {
      const layer = state.layers.find((l) => l.key === event.key)
      if (!layer || !layer.ready) return noop(state)
      if (state.settles.some((s) => s.key === event.key)) return noop(state)
      const at = event.now + (layer.fade ? COVER_FADE_MS : COVER_CUT_MS)
      return {
        state: {
          ...state,
          settles: [...state.settles, { key: layer.key, spec: layer.spec, at }]
        },
        dropped: [],
        changed: false,
        shown: [{ key: layer.key, media: shownOf(layer) }],
        settled: []
      }
    }

    case 'videoFailed': {
      const l = state.layers.find((x) => x.key === event.key)
      if (!l || l.failed) return noop(state)
      const layers = state.layers.map((x) => (x.key === event.key ? { ...x, failed: true } : x))
      return {
        state: { ...state, layers },
        dropped: [],
        changed: true,
        shown: [],
        settled: [],
        releaseVideo: event.key
      }
    }

    case 'failed': {
      const ls = state.layers
      const l = ls.find((x) => x.key === event.key)
      if (!l || l.ready) return noop(state)
      const hasReady = ls.some((x) => x.key !== event.key && x.ready)
      const keptPicture = ls.some((x) => x.key !== event.key && x.ready && x.spec !== null)
      const layers = ls.filter((x) => x.key !== event.key)
      const settles = state.settles.filter((s) => s.key !== event.key)
      const warning = keptPicture ? SLIDE_LOAD_ERROR_KEPT : SLIDE_LOAD_ERROR
      return {
        state: { ...state, layers, warning, settles },
        dropped: [event.key],
        changed: true,
        warning,
        shown: hasReady ? [] : [{ key: event.key, media: null }],
        settled: []
      }
    }

    case 'remove': {
      if (!state.layers.some((x) => x.key === event.key)) return noop(state)
      return {
        state: {
          ...state,
          layers: state.layers.filter((x) => x.key !== event.key),
          settles: state.settles.filter((s) => s.key !== event.key)
        },
        dropped: [event.key],
        changed: true,
        shown: [],
        settled: []
      }
    }

    case 'fadeDone': {
      const due = state.settles
        .filter((s) => s.at <= event.now)
        .sort((a, b) => a.at - b.at || a.key - b.key)
      if (due.length === 0) return noop(state)
      let layers = state.layers
      const settled: (LayerSpec | null)[] = []
      for (const s of due) {
        layers = layers.filter((l) => l.key >= s.key)
        if (layers.at(-1)?.key === s.key) settled.push(s.spec)
      }
      const keep = new Set(layers.map((l) => l.key))
      const dropped = state.layers.filter((l) => !keep.has(l.key)).map((l) => l.key)
      const settles = state.settles.filter((s) => s.at > event.now && keep.has(s.key))
      return {
        state: { ...state, layers, settles },
        dropped,
        changed: dropped.length > 0,
        shown: [],
        settled
      }
    }
  }
}
