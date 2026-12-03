import { createRequire } from 'module'
import type KoffiModule from 'koffi'

const GWL_EXSTYLE = -20
const WS_EX_TOPMOST = 0x8
const SWP_NOSIZE_NOMOVE_NOACTIVATE = 0x13

type User32 = {
  exStyle: (h: bigint, i: number) => number
  setPos: (
    h: bigint,
    after: bigint,
    x: number,
    y: number,
    w: number,
    hh: number,
    f: number
  ) => boolean
}
let user32: User32 | null | undefined

function load(): User32 | null {
  try {
    const koffi = createRequire(__filename)('koffi') as typeof KoffiModule
    const lib = koffi.load('user32.dll')
    return {
      exStyle: lib.func('long __stdcall GetWindowLongW(intptr h, int i)'),
      setPos: lib.func(
        'bool __stdcall SetWindowPos(intptr h, intptr after, int x, int y, int w, int hh, uint f)'
      )
    }
  } catch (e) {
    console.warn('[slideshow] user32 unavailable, PowerPoint stays under the output:', e)
    return null
  }
}

/**
 * Windows: puts our own window `own` directly below `other` (Electron only has `moveAbove`). Refused unless `other`
 * is still topmost: below a normal window ours would stop being topmost and the desktop could show.
 */
export function placeBelow(own: string | null, other: string): boolean {
  if (user32 === undefined) user32 = load()
  if (!user32 || !own) return false
  if (!(user32.exStyle(BigInt(other), GWL_EXSTYLE) & WS_EX_TOPMOST)) return false
  return user32.setPos(BigInt(own), BigInt(other), 0, 0, 0, 0, SWP_NOSIZE_NOMOVE_NOACTIVATE)
}
