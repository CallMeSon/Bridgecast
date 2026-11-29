import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import {
  FakeKeyHook,
  HelperKeyHook,
  KeyHookSupervisor,
  keyBridgeExePath,
  type KeyHook
} from './key-hook'
import type { BridgeChild } from './slideshow/powerpoint-engine'

class Hook extends FakeKeyHook {
  stopped = false
  hung = false
  exit: () => void = () => {}
  on(ev: 'key', cb: (vk: number) => void): void
  on(ev: 'exit', cb: () => void): void
  on(ev: 'key' | 'exit', cb: (vk: number) => void): void {
    if (ev === 'exit') this.exit = cb as () => void
    else super.on(ev, cb)
  }
  ping(): Promise<void> {
    return this.hung ? Promise.reject(new Error('timeout')) : Promise.resolve()
  }
  stop(): void {
    this.stopped = true
    super.stop()
  }
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function rig(missing = false) {
  const made: Hook[] = []
  const keys: number[] = []
  const onChange = vi.fn()
  const s = new KeyHookSupervisor({
    create: (): KeyHook => {
      const h = new Hook({ missing })
      made.push(h)
      return h
    },
    onKey: (vk) => void keys.push(vk),
    onChange,
    warn: () => {}
  })
  return { s, made, keys, onChange, last: () => made[made.length - 1] }
}

const tick = (ms = 0): Promise<unknown> => vi.advanceTimersByTimeAsync(ms)

beforeEach(() => void vi.useFakeTimers())
afterEach(() => void vi.useRealTimers())

describe('KeyHookSupervisor', () => {
  it('is ready after start and sends the remembered keys', async () => {
    const { s, last, keys, onChange } = rig()
    s.run(true)
    s.take([34])
    expect(onChange).not.toHaveBeenCalled()
    await tick()
    expect(s.ready).toBe(true)
    expect(last().taken).toEqual([34])
    expect(onChange).toHaveBeenCalledTimes(1)
    expect(last().press(34)).toBe(true)
    expect(keys).toEqual([34])
    s.take([])
    expect(last().press(34)).toBe(false)
  })

  it('restarts after an exit and after a ping without answer', async () => {
    const { s, made, last } = rig()
    s.run(true)
    s.take([34])
    await tick()
    last().exit()
    expect(s.ready).toBe(false)
    await tick(1000)
    expect(made).toHaveLength(2)
    expect(last().taken).toEqual([34])
    last().hung = true
    await tick(1000)
    expect(made[1].stopped).toBe(true)
    await tick(1000)
    expect(made).toHaveLength(3)
    expect(s.ready).toBe(true)
  })

  it('gives up after three restarts', async () => {
    const { s, made, last } = rig()
    s.run(true)
    for (let i = 0; i < 4; i++) {
      await tick(1000)
      last().exit()
    }
    await tick(10_000)
    expect(made).toHaveLength(4)
    expect(s.failed).toBe(true)
    expect(s.ready).toBe(false)
    s.run(true)
    await tick(10_000)
    expect(made).toHaveLength(4)
  })

  it('a start that rejects counts as a restart and ends in failed', async () => {
    const { s, made, onChange } = rig(true)
    s.run(true)
    await tick(10_000)
    expect(made).toHaveLength(4)
    expect(s.failed).toBe(true)
    expect(onChange).toHaveBeenCalledTimes(1)
  })

  it('run(false) during the backoff starts nothing more', async () => {
    const { s, made, last } = rig()
    s.run(true)
    await tick()
    last().exit()
    s.run(false)
    await tick(10_000)
    expect(made).toHaveLength(1)
    expect(s.ready).toBe(false)
  })

  it('run(false) while starting stops that helper and stays not ready', async () => {
    const { s, last } = rig()
    s.run(true)
    s.run(false)
    await tick()
    expect(last().stopped).toBe(true)
    expect(s.ready).toBe(false)
  })

  it('run(false) then run(true) clears failed', async () => {
    const { s, made } = rig(true)
    s.run(true)
    await tick(10_000)
    s.run(false)
    expect(s.failed).toBe(false)
    s.run(true)
    await tick(10_000)
    expect(made).toHaveLength(8)
  })
})

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function fakeChild() {
  const sent: Record<string, unknown>[] = []
  let out: (c: string) => void = () => {}
  let exit: (code: number | null) => void = () => {}
  const child: BridgeChild = {
    stdin: {
      write: (line: string) => {
        const m = JSON.parse(line) as Record<string, unknown>
        sent.push(m)
        queueMicrotask(() => out(JSON.stringify({ id: m.id, ok: true }) + '\n'))
      },
      end: () => {}
    },
    stdout: { on: (_e, cb) => void (out = cb) },
    on: ((ev: string, cb: (code: number | null) => void) => {
      if (ev === 'exit') exit = cb
    }) as BridgeChild['on'],
    kill: vi.fn()
  }
  return { child, sent, emit: (o: object) => out(JSON.stringify(o) + '\n'), exit: () => exit(1) }
}

describe('HelperKeyHook', () => {
  it('passes --parent, sends set, and reports key events and an unasked exit', async () => {
    const f = fakeChild()
    const spawn = vi.fn(() => f.child)
    const h = new HelperKeyHook({ exe: 'k.exe', parentPid: 42, spawn, exists: () => true })
    const keys: number[] = []
    const exit = vi.fn()
    h.on('key', (vk) => void keys.push(vk))
    h.on('exit', exit)
    await h.start()
    expect(spawn).toHaveBeenCalledWith('k.exe', ['--parent', '42'])
    await h.set([34, 33])
    expect(f.sent.at(-1)).toMatchObject({ cmd: 'set', keys: [34, 33] })
    f.emit({ event: 'key', vk: 34 })
    f.emit({ event: 'key', vk: 'x' })
    expect(keys).toEqual([34])
    f.exit()
    expect(exit).toHaveBeenCalledTimes(1)
  })

  it('stop kills the helper without reporting an exit', async () => {
    const f = fakeChild()
    const h = new HelperKeyHook({
      exe: 'k.exe',
      parentPid: 1,
      spawn: () => f.child,
      exists: () => true
    })
    const exit = vi.fn()
    h.on('exit', exit)
    await h.start()
    h.stop()
    f.exit()
    expect(f.child.kill).toHaveBeenCalled()
    expect(exit).not.toHaveBeenCalled()
  })

  it('start rejects when the exe does not exist', async () => {
    const spawn = vi.fn()
    const h = new HelperKeyHook({ exe: 'nope', parentPid: 1, spawn, exists: () => false })
    await expect(h.start()).rejects.toThrow('nope')
    expect(spawn).not.toHaveBeenCalled()
  })
})

describe('keyBridgeExePath', () => {
  it('uses resources packaged and the build output in dev', () => {
    const o = { resourcesPath: '/res', appPath: '/app' }
    expect(keyBridgeExePath({ ...o, packaged: true }).replace(/\\/g, '/')).toBe(
      '/res/key-bridge/key-bridge.exe'
    )
    expect(keyBridgeExePath({ ...o, packaged: false }).replace(/\\/g, '/')).toBe(
      '/app/native/key-bridge/bin/Release/net48/key-bridge.exe'
    )
  })
})
