import type { DecksView } from './decks-view'

/** Toolbar, full Key visual block and one list row, in px (app.css, kv-upload-block.tsx). */
const BAR = 48
const KV_FULL = 200
const ROW = 52
/** Grid card: 16:9 tile of the column width plus name and sub line; grid padding 4 + 12. */
const CARD_TEXT = 50
const GRID_PAD = 16
const CARD_MIN = 240
const GAP = 8
const SIDE_PAD = 24
/** From this width the Key visual gets its own column beside the list. */
const WIDE = 640
/** The column needs this height for a readable thumbnail; below it the KV is one row. */
const SIDE_MIN_HEIGHT = 200

export interface KvLayout {
  /**
   * `side` = the full block in a column beside the list (wide panel); `full` = the full block
   * below the list (tall panel); `row` = one line, used when the panel is short.
   */
  kv: 'side' | 'full' | 'row'
  /** Height the deck scroller keeps: one full list row or one full grid card. */
  listMin: number
}

/** What the Decks panel (aside, px) gives the deck list and what the Key visual gets. */
export function kvLayout(width: number, height: number, view: DecksView): KvLayout {
  if (width >= WIDE && height >= SIDE_MIN_HEIGHT) {
    return { kv: 'side', listMin: ROW }
  }
  if (view === 'list') {
    // The full block only when the list keeps about three rows.
    return { kv: height >= BAR + ROW * 3 + KV_FULL ? 'full' : 'row', listMin: ROW }
  }
  const inner = Math.max(width - SIDE_PAD, 0)
  const cols = Math.max(1, Math.floor((inner + GAP) / (CARD_MIN + GAP)))
  const col = (inner - GAP * (cols - 1)) / cols
  const card = Math.ceil((col * 9) / 16) + CARD_TEXT
  return {
    kv: height >= BAR + card + GRID_PAD + KV_FULL ? 'full' : 'row',
    listMin: card + GRID_PAD
  }
}
