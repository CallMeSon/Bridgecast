import { describe, expect, it } from 'vitest'
import { stillOf, type LayerSpec } from './layers'

const video: LayerSpec = { id: 'v', kind: 'video', url: 'v.mp4', poster: 'p.png', fit: 'fit' }
const clock = { playing: true, at: 35, since: 1000, loop: false, seek: 0, duration: 75 }

describe('stillOf', () => {
  it('a slow video starting from its beginning gets its still', () => {
    expect(stillOf(video, 1000)).toBe('p.png')
    expect(stillOf({ ...video, clock: { ...clock, at: 0, playing: false } }, 9000)).toBe('p.png')
  })
  it('a video coming back in the middle gets none: its opening picture would jump', () =>
    expect(stillOf({ ...video, clock }, 1200)).toBeNull())
})
