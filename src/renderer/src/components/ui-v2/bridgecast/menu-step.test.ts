import { describe, expect, it } from 'vitest'
import { menuStep, type StepItem } from './menu-step'

const item = (row: string | null = null, extra: Partial<StepItem> = {}): StepItem => ({
  row,
  checked: false,
  disabled: false,
  ...extra
})

/** Rename, [up (off), down], Sound, [Fit, Fill (chosen), Stretch], Remove. */
const MENU = [
  item(),
  item('Move', { disabled: true }),
  item('Move'),
  item(),
  item('Display mode'),
  item('Display mode', { checked: true }),
  item('Display mode'),
  item()
]

describe('menuStep', () => {
  it('steps down and up one row at a time, to the chosen or first usable item', () => {
    expect(menuStep(MENU, 0, 'ArrowDown')).toBe(2)
    expect(menuStep(MENU, 1, 'ArrowDown')).toBe(3)
    expect(menuStep(MENU, 3, 'ArrowDown')).toBe(5)
    expect(menuStep(MENU, 6, 'ArrowDown')).toBe(7)
    expect(menuStep(MENU, 7, 'ArrowUp')).toBe(5)
  })

  it('leaves a step between two plain items to React Aria', () => {
    expect(menuStep([item(), item()], 0, 'ArrowDown')).toBeNull()
  })

  it('moves inside a row with left and right, also onto a disabled button, and wraps', () => {
    expect(menuStep(MENU, 2, 'ArrowLeft')).toBe(1)
    expect(menuStep(MENU, 4, 'ArrowLeft')).toBe(6)
    expect(menuStep(MENU, 6, 'ArrowRight')).toBe(4)
  })

  it('takes no left or right on a plain item, and no key from outside the items', () => {
    expect(menuStep(MENU, 0, 'ArrowRight')).toBeNull()
    expect(menuStep(MENU, -1, 'ArrowDown')).toBeNull()
  })
})
