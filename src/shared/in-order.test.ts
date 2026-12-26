import { describe, expect, it } from 'vitest'
import { inOrder } from './in-order'

describe('inOrder', () => {
  it('keeps the order, goes on past a lost block and holds no more than the limit', () => {
    const out: number[] = []
    const push = inOrder<number>((b) => out.push(b), 2)
    const send = (...indexes: number[]): void => indexes.forEach((i) => push(i, i))

    send(0, 1)
    expect(out).toEqual([0, 1])
    send(3, 2) // swapped
    expect(out).toEqual([0, 1, 2, 3])
    send(5, 6) // 4 is missing: two later blocks wait for it
    expect(out).toEqual([0, 1, 2, 3])
    send(7) // a third is over the limit
    expect(out).toEqual([0, 1, 2, 3, 5, 6, 7])
    send(4, 8) // the late one is dropped
    expect(out).toEqual([0, 1, 2, 3, 5, 6, 7, 8])
  })
})
