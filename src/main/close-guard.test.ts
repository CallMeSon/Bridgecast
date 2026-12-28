import { describe, expect, it } from 'vitest'
import { ANSWER_MS, createCloseGuard, type CloseGuard } from './close-guard'

function rig(): { guard: CloseGuard; wait(ms: number): void } {
  let time = 1000
  const guard = createCloseGuard(() => time)
  return { guard, wait: (ms: number) => void (time += ms) }
}

describe('closing the console window', () => {
  it('closes at once with nothing on air', () => {
    expect(rig().guard.next(false)).toBe('close')
  })

  it('asks on air, again after each question the page showed', () => {
    const { guard, wait } = rig()
    expect(guard.next(true)).toBe('ask')
    guard.shown()
    wait(60_000)
    expect(guard.next(true)).toBe('ask')
  })

  it('closes after the operator confirms', () => {
    const { guard } = rig()
    guard.next(true)
    guard.shown()
    guard.confirm()
    expect(guard.next(true)).toBe('close')
  })

  it('cannot be kept open by a page that does not answer', () => {
    const { guard, wait } = rig()
    expect(guard.next(true)).toBe('ask')
    wait(ANSWER_MS - 1)
    expect(guard.next(true)).toBe('wait')
    wait(1)
    expect(guard.next(true)).toBe('force')
  })

  it('forgets an unanswered question once the show is off air', () => {
    const { guard, wait } = rig()
    guard.next(true)
    wait(ANSWER_MS)
    expect(guard.next(false)).toBe('close')
    expect(guard.next(true)).toBe('ask')
  })
})
