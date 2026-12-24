/** One menu item as the arrow keys see it. Items of one `row` sit side by side. */
export interface StepItem {
  row: string | null
  checked: boolean
  disabled: boolean
}

/**
 * The item an arrow key goes to in a menu with rows: up and down step rows, left and right move
 * inside one (wrapping). Null leaves the key to React Aria's own menu keys.
 */
export function menuStep(items: readonly StepItem[], from: number, key: string): number | null {
  const at = items[from]
  if (!at) return null
  const rowOf = (row: string): number[] => items.flatMap((x, i) => (x.row === row ? [i] : []))

  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    if (at.row === null) return null
    const row = rowOf(at.row)
    const d = key === 'ArrowRight' ? 1 : -1
    return row[(row.indexOf(from) + d + row.length) % row.length]
  }
  if (key !== 'ArrowUp' && key !== 'ArrowDown') return null

  const d = key === 'ArrowDown' ? 1 : -1
  let next = from
  do next = (next + d + items.length) % items.length
  while (next !== from && at.row !== null && items[next].row === at.row)
  const row = items[next].row
  if (row === null) return at.row === null ? null : next
  const mates = rowOf(row)
  return mates.find((i) => items[i].checked) ?? mates.find((i) => !items[i].disabled) ?? mates[0]
}
