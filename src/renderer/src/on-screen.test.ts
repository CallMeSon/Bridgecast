import { describe, expect, it } from 'vitest'
import { outputsBehind } from './on-screen'

const outputs = new Map([['hdmi', { url: 'slide://d/002.png?v=1', at: 1000 }]])

describe('outputsBehind', () => {
  it('holds the label back while an output shows another picture', () =>
    expect(outputsBehind(outputs, ['slide://d/003.png'], 1100)).toBe(true))
  it('versions of the same file are the same picture', () =>
    expect(outputsBehind(outputs, ['slide://d/002.png'], 1100)).toBe(false))
  it('the same slide read from the other address is the same picture', () => {
    const seen = new Map([['hdmi', { url: 'http://slide.localhost/d/002.png?v=2', at: 1000 }]])
    const folder = 'https://bridgecast-slides.example'
    expect(outputsBehind(seen, [`${folder}/d/002.png?v=1`], 1100)).toBe(false)
    expect(outputsBehind(seen, [`${folder}/other/002.png?v=1`], 1100)).toBe(true)
  })
  it('the same file name in another deck is another picture', () =>
    expect(outputsBehind(outputs, ['slide://other/002.png'], 1100)).toBe(true))
  it('an output that stopped reporting no longer counts', () =>
    expect(outputsBehind(outputs, ['slide://d/003.png'], 4000)).toBe(false))
  it('a stream or black wants no picture', () =>
    expect(outputsBehind(outputs, [], 1100)).toBe(false))
})
