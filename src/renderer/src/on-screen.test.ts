import { describe, expect, it } from 'vitest'
import { outputsBehind } from './on-screen'

const outputs = new Map([['hdmi', { url: 'slide://d/002.png?v=1', at: 1000 }]])

describe('outputsBehind', () => {
  it('holds the label back while an output shows another picture', () =>
    expect(outputsBehind(outputs, ['slide://d/003.png'], 1100)).toBe(true))
  it('versions of the same file are the same picture', () =>
    expect(outputsBehind(outputs, ['slide://d/002.png'], 1100)).toBe(false))
  it('an output that stopped reporting no longer counts', () =>
    expect(outputsBehind(outputs, ['slide://d/003.png'], 4000)).toBe(false))
  it('a stream or black wants no picture', () =>
    expect(outputsBehind(outputs, [], 1100)).toBe(false))
})
