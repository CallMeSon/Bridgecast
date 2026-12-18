import { createRequire } from 'node:module'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { isDeepStrictEqual } from 'node:util'
export { initialState } from '../../../src/shared/program'

const dir = path.dirname(fileURLToPath(import.meta.url))
const require = createRequire(import.meta.url)
const rust = require(path.resolve(dir, '../crates/program-rs/index.cjs'))

export const kvOnAir = rust.kvOnAir
export const zoomApplies = rust.zoomApplies
export const segmentOfDeck = rust.segmentOfDeck
export const pendingTake = rust.pendingTake
export const webKey = rust.webKey

// Note: crossing N-API allocates a fresh JS object. `src/shared/program.test.ts`
// checks reference identity (`toBe(s)`) for no-op calls; this shim preserves that
// contract on deep equality so we can test the Rust port against all 127 tests.
export function locateShown(shown: unknown, deck: unknown): unknown {
  const out = rust.locateShown(shown, deck)
  return isDeepStrictEqual(out, shown) ? shown : out
}

export function followSlideOrder(state: unknown, deckId: string, order: number[]): unknown {
  const out = rust.followSlideOrder(state, deckId, order)
  return isDeepStrictEqual(out, state) ? state : out
}

export function reduce(
  state: unknown,
  action: unknown,
  decks: unknown,
  sections?: unknown,
  now?: unknown
): unknown {
  const out = rust.reduce(state, action, decks, sections, now)
  return isDeepStrictEqual(out, state) ? state : out
}

export function reconcile(state: unknown, decks: unknown): unknown {
  const out = rust.reconcile(state, decks)
  return isDeepStrictEqual(out, state) ? state : out
}
