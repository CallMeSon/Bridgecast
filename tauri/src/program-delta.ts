import type { ProgramState } from '../../src/shared/program'

export interface ProgramFullWire {
  kind: 'full'
  v: number
  state: ProgramState
}

export interface ProgramDeltaWire {
  kind: 'delta'
  base: number
  v: number
  set?: Record<string, unknown>
  unset?: string[]
  shownSet?: Record<string, unknown>
  shownUnset?: string[]
}

export type ProgramWire = ProgramState | ProgramFullWire | ProgramDeltaWire

export type ApplyResult =
  | { kind: 'ok'; state: ProgramState }
  | { kind: 'stale' }
  | { kind: 'resync'; reason: 'late' | 'gap' }

function isRecord(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

/**
 * Applies delta patch fields onto a state object without version checks.
 * Exported for tests that demonstrate how an unguarded delta receiver corrupts state.
 */
export function applyDeltaFieldsUnsafe(
  base: ProgramState,
  patch: ProgramDeltaWire
): ProgramState {
  const next: Record<string, unknown> = { ...(base as unknown as Record<string, unknown>) }
  if (patch.set) {
    for (const [k, v] of Object.entries(patch.set)) {
      next[k] = v
    }
  }
  if (patch.unset) {
    for (const k of patch.unset) {
      delete next[k]
    }
  }
  if ((patch.shownSet || patch.shownUnset) && isRecord(next.shown)) {
    const shown: Record<string, unknown> = { ...next.shown }
    if (patch.shownSet) {
      for (const [k, v] of Object.entries(patch.shownSet)) {
        shown[k] = v
      }
    }
    if (patch.shownUnset) {
      for (const k of patch.shownUnset) {
        delete shown[k]
      }
    }
    next.shown = shown
  }
  return next as unknown as ProgramState
}

/**
 * Per-window receiver for versioned `program:state` broadcasts.
 * Refuses to apply a delta onto a missing, stale, or mismatched base version, asking the caller
 * to fetch a full snapshot via `getSession()` instead of showing corrupted state on air.
 */
export class ProgramDeltaReceiver {
  private version: number | null = null
  private state: ProgramState | null = null

  current(): { version: number | null; state: ProgramState | null } {
    return { version: this.version, state: this.state }
  }

  /** Seeds or resyncs from `getSession()`. Ignores replies older than what was already seen. */
  applySession(state: ProgramState, version?: number): boolean {
    if (typeof version === 'number') {
      if (this.version !== null && version < this.version) {
        return false
      }
      this.version = version
      this.state = state
      return true
    }
    if (this.state === null) {
      this.state = state
      return true
    }
    return false
  }

  applyWire(wire: ProgramWire): ApplyResult {
    if (!isRecord(wire) || !('kind' in wire)) {
      const full = wire as ProgramState
      this.state = full
      return { kind: 'ok', state: full }
    }
    if (wire.kind === 'full') {
      const msg = wire as ProgramFullWire
      if (this.version !== null && msg.v < this.version) {
        return { kind: 'stale' }
      }
      this.version = msg.v
      this.state = msg.state
      return { kind: 'ok', state: msg.state }
    }
    if (wire.kind === 'delta') {
      const msg = wire as ProgramDeltaWire
      if (this.state === null || this.version === null) {
        return { kind: 'resync', reason: 'late' }
      }
      if (msg.v <= this.version) {
        return { kind: 'stale' }
      }
      if (msg.base !== this.version) {
        return { kind: 'resync', reason: 'gap' }
      }
      const next = applyDeltaFieldsUnsafe(this.state, msg)
      this.version = msg.v
      this.state = next
      return { kind: 'ok', state: next }
    }
    return { kind: 'stale' }
  }
}
