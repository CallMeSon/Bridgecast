import { describe, expect, it } from 'vitest'
import { fitHeader, listOverflows } from './header-room'

/** A header whose list is as wide as `widths` says for each `data-room`. */
function fake(
  content: number,
  widths: Record<string, number>,
  button = false
): { header: HTMLElement; list: HTMLElement; style: Record<string, string> } {
  const style: Record<string, string> = {}
  const header = {
    dataset: {} as Record<string, string>,
    removeAttribute: (): boolean => delete header.dataset.room,
    querySelector: (): unknown => list
  }
  const list = {
    scrollWidth: content,
    get clientWidth(): number {
      return widths[header.dataset.room]
    },
    parentElement: { querySelector: (): unknown => (button ? {} : null) },
    style: {
      setProperty: (name: string, value: string): string => (style[name] = value),
      removeProperty: (name: string): boolean => delete style[name]
    }
  }
  return { header: header as unknown as HTMLElement, list: list as unknown as HTMLElement, style }
}
const WIDTHS = { '0': 400, '1': 560, '1 2': 620 }
const room = (content: number, button = false): [string | undefined, string | undefined] => {
  const f = fake(content, WIDTHS, button)
  fitHeader(f.header)
  return [f.header.dataset.room, f.style['--tab-max']]
}

describe('fitHeader', () => {
  it('keeps every word while the tabs fit', () => {
    expect(room(401)).toEqual(['0', undefined])
  })
  it('drops the output words first, then the canvas number', () => {
    expect(room(500)).toEqual(['1', undefined])
    expect(room(600)).toEqual(['1 2', undefined])
  })
  it('lets the row scroll last, with no tab wider than half of it', () => {
    expect(room(900)).toEqual(['1 2', '286px'])
    expect(room(900, true)).toEqual(['1 2', '304px'])
  })
  it('does not count the All open events button as room taken', () => {
    expect(listOverflows(fake(430, { undefined: 400 }, true).list)).toBe(false)
    expect(listOverflows(fake(430, { undefined: 400 }).list)).toBe(true)
  })
})
