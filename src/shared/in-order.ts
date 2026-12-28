/**
 * Delivers blocks in the order they were sent (`index` counts from 0) without waiting for ever for
 * one that never arrives: once more than `limit` later blocks wait, it is given up, and dropped if
 * it still comes.
 */
export function inOrder<T>(
  deliver: (block: T) => void,
  limit = 5
): (index: number, block: T) => void {
  let next = 0
  const waiting = new Map<number, T>()
  return (index, block) => {
    if (index < next) return
    waiting.set(index, block)
    if (waiting.size > limit) next = Math.min(...waiting.keys())
    for (let b = waiting.get(next); b !== undefined; b = waiting.get(next)) {
      waiting.delete(next++)
      deliver(b)
    }
  }
}
