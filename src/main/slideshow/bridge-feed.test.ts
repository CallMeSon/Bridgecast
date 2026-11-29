import { describe, expect, it } from 'vitest'
import { BridgeClient, type BridgeEvent } from './bridge-protocol'

const event = (extra: Record<string, unknown>): string =>
  JSON.stringify({ event: 'exited', ...extra }) + '\n'

function client(): { c: BridgeClient; seen: BridgeEvent[] } {
  const c = new BridgeClient(() => {})
  const seen: BridgeEvent[] = []
  c.onEvent((e) => seen.push(e))
  return { c, seen }
}

describe('BridgeClient.feed', () => {
  it('reassembles lines split anywhere, several to a chunk included', () => {
    const { c, seen } = client()
    const text = event({ n: 1 }) + event({ n: 2 }) + '\n' + event({ n: 3 })
    for (let i = 0; i < text.length; i += 7) c.feed(text.slice(i, i + 7))
    c.feed(event({ n: 4 }) + event({ n: 5 }))
    expect(seen.map((e) => (e as unknown as { n: number }).n)).toEqual([1, 2, 3, 4, 5])
  })

  it('takes a 16 MB line in 4 KB pieces in linear time', () => {
    const { c, seen } = client()
    const line = event({ png: 'x'.repeat(16 << 20) })
    const t0 = performance.now()
    for (let i = 0; i < line.length; i += 4096) c.feed(line.slice(i, i + 4096))
    expect(seen).toHaveLength(1)
    expect(performance.now() - t0).toBeLessThan(1000)
  })
})
