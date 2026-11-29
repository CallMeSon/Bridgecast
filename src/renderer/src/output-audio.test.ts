import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { IDLE_SUSPEND_MS, OutputAudio, findMonitor } from './output-audio'

/** A hand-written AudioContext: records the graph the class builds. */
// eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the inferred type of the recorded fakes is the point
function fakeContext(
  opts: {
    moduleRejects?: boolean
    sinkRejects?: boolean
    noSinkId?: boolean
    state?: string
    analyser?: boolean
  } = {}
) {
  const destination = { name: 'destination' }
  /** A node that remembers what it is connected to, as well as the calls made on it. */
  const makeNode = (): {
    gain: { value: number; setTargetAtTime: ReturnType<typeof vi.fn> }
    links: Set<unknown>
    connect: ReturnType<typeof vi.fn>
    disconnect: ReturnType<typeof vi.fn>
  } => {
    const links = new Set<unknown>()
    return {
      gain: { value: 1, setTargetAtTime: vi.fn() },
      links,
      connect: vi.fn((to: unknown) => void links.add(to)),
      disconnect: vi.fn((to?: unknown) => (to === undefined ? links.clear() : links.delete(to)))
    }
  }
  const gainNode = makeNode()
  let gains = 0
  /** Fills the analyser's block with `samples` (the rest stays 0). */
  const analyser = {
    fftSize: 0,
    samples: [] as number[],
    getFloatTimeDomainData: vi.fn((a: Float32Array) => a.set(analyser.samples)),
    connect: vi.fn(),
    disconnect: vi.fn()
  }
  const sources: {
    el: unknown
    connect: ReturnType<typeof vi.fn>
    disconnect: ReturnType<typeof vi.fn>
  }[] = []
  const ctx = {
    currentTime: 12.5,
    state: opts.state ?? 'running',
    destination,
    // The first gain is the sound path's; the silent sinks get their own nodes.
    createGain: vi.fn(() => (gains++ === 0 ? gainNode : makeNode())),
    ...(opts.analyser ? { createAnalyser: vi.fn(() => analyser) } : {}),
    createMediaStreamSource: vi.fn((stream: unknown) => {
      const s = { el: stream, connect: vi.fn(), disconnect: vi.fn() }
      sources.push(s)
      return s
    }),
    createMediaElementSource: vi.fn((el: unknown) => {
      const s = { el, connect: vi.fn(), disconnect: vi.fn() }
      sources.push(s)
      return s
    }),
    resume: vi.fn(() => {
      ctx.state = 'running'
      return Promise.resolve()
    }),
    suspend: vi.fn(() => {
      ctx.state = 'suspended'
      return Promise.resolve()
    }),
    close: vi.fn(() => Promise.resolve()),
    audioWorklet: {
      addModule: vi.fn(() =>
        opts.moduleRejects ? Promise.reject(new Error('blocked')) : Promise.resolve()
      )
    },
    ...(opts.noSinkId
      ? {}
      : {
          setSinkId: vi.fn((id: string) =>
            opts.sinkRejects ? Promise.reject(new Error(`no ${id}`)) : Promise.resolve()
          )
        })
  }
  return { ctx, gainNode, destination, sources, analyser, makeNode }
}

function fakeVideo(): { volume: number; setSinkId: ReturnType<typeof vi.fn> } {
  return { volume: 1, setSinkId: vi.fn(() => Promise.resolve()) }
}

const asCtx = (c: unknown): AudioContext => c as AudioContext
const asVideo = (v: unknown): HTMLVideoElement => v as HTMLVideoElement

describe('OutputAudio', () => {
  it('connects an element to the shared gain and the destination once, even if attached twice', () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    const v = fakeVideo()
    a.attach(asVideo(v))
    a.attach(asVideo(v))
    expect(f.ctx.createMediaElementSource).toHaveBeenCalledTimes(1)
    expect(f.sources[0].connect).toHaveBeenCalledTimes(1)
    expect(f.sources[0].connect).toHaveBeenCalledWith(f.gainNode)
    expect(f.gainNode.connect).toHaveBeenCalledWith(f.destination)
    expect(a.fallback).toBe(false)
  })

  it('hands a detached element back and reconnects its one source node', () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    const v = fakeVideo()
    a.attach(asVideo(v))
    expect(a.reuse()).toBeUndefined()
    a.detach(asVideo(v))
    a.detach(asVideo(v))
    expect(a.reuse()).toBe(v)
    expect(a.reuse()).toBeUndefined()
    a.attach(asVideo(v))
    expect(f.ctx.createMediaElementSource).toHaveBeenCalledTimes(1)
    expect(f.sources[0].connect).toHaveBeenCalledTimes(2)
  })

  it('forgets spare elements when closed (their context is gone)', () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    a.attach(asVideo(fakeVideo()))
    a.close()
    expect(a.reuse()).toBeUndefined()
  })

  it('shares one gain node between elements', () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    a.attach(asVideo(fakeVideo()))
    a.attach(asVideo(fakeVideo()))
    expect(f.ctx.createGain).toHaveBeenCalledTimes(1)
    expect(f.ctx.createMediaElementSource).toHaveBeenCalledTimes(2)
  })

  it('setGain ramps with setTargetAtTime(g, currentTime, 0.015)', () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    a.attach(asVideo(fakeVideo()))
    a.setGain(0.25)
    expect(f.gainNode.gain.setTargetAtTime).toHaveBeenCalledWith(0.25, 12.5, 0.015)
  })

  it('a gain set before the first attach is the starting gain', () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    a.setGain(0.5)
    a.attach(asVideo(fakeVideo()))
    expect(f.gainNode.gain.value).toBe(0.5)
  })

  it('resumes a suspended context so sound plays; a rejected resume is only logged', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const f = fakeContext({ state: 'suspended' })
    f.ctx.resume.mockImplementation(() => Promise.reject(new Error('blocked')))
    const a = new OutputAudio(() => asCtx(f.ctx))
    a.attach(asVideo(fakeVideo()))
    expect(f.ctx.resume).toHaveBeenCalled()
    await Promise.resolve()
    await Promise.resolve()
    expect(a.fallback).toBe(false)
    warn.mockRestore()
  })

  it('falls back to element volume when the context cannot be created, logging once', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const a = new OutputAudio(() => {
      throw new Error('no AudioContext')
    })
    const v1 = fakeVideo()
    const v2 = fakeVideo()
    a.attach(asVideo(v1))
    a.attach(asVideo(v2))
    expect(a.fallback).toBe(true)
    a.setGain(0.4)
    expect(v1.volume).toBe(0.4)
    expect(v2.volume).toBe(0.4)
    expect(warn).toHaveBeenCalledTimes(1)
    warn.mockRestore()
  })

  it('a gain set before attach reaches a fallback element', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const a = new OutputAudio(() => {
      throw new Error('x')
    })
    a.setGain(0.3)
    const v = fakeVideo()
    a.attach(asVideo(v))
    expect(v.volume).toBe(0.3)
    warn.mockRestore()
  })

  it('falls back when createMediaElementSource throws', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const f = fakeContext()
    f.ctx.createMediaElementSource.mockImplementation(() => {
      throw new Error('InvalidStateError')
    })
    const a = new OutputAudio(() => asCtx(f.ctx))
    const v = fakeVideo()
    a.attach(asVideo(v))
    expect(a.fallback).toBe(true)
    a.setGain(0.6)
    expect(v.volume).toBe(0.6)
    warn.mockRestore()
  })

  it('an element that cannot connect uses its volume while connected ones stay in the graph', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    const ok = fakeVideo()
    const bad = fakeVideo()
    a.attach(asVideo(ok))
    f.ctx.createMediaElementSource.mockImplementationOnce(() => {
      throw new Error('InvalidStateError')
    })
    a.attach(asVideo(bad))
    a.setGain(0.5)
    expect(f.sources[0].disconnect).not.toHaveBeenCalled()
    expect(f.gainNode.gain.setTargetAtTime).toHaveBeenCalledWith(0.5, 12.5, 0.015)
    expect(bad.volume).toBe(0.5)
    expect(ok.volume).toBe(1)
    warn.mockRestore()
  })

  it('routes the sink through the context', async () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    const v = fakeVideo()
    a.attach(asVideo(v))
    await a.setSink('dev')
    expect(f.ctx.setSinkId).toHaveBeenCalledWith('dev')
    expect(v.setSinkId).not.toHaveBeenCalled()
  })

  it('a sink the context rejects leaves connected elements alone and is retried by the next setSink', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const f = fakeContext()
    f.ctx.setSinkId?.mockRejectedValueOnce(new Error('no dev'))
    const a = new OutputAudio(() => asCtx(f.ctx))
    const v = fakeVideo()
    a.attach(asVideo(v))
    await a.setSink('dev')
    // The element is in the graph: its own setSinkId would do nothing for it.
    expect(v.setSinkId).not.toHaveBeenCalled()
    expect(a.fallback).toBe(false)
    await a.setSink('dev2')
    expect(f.ctx.setSinkId).toHaveBeenCalledTimes(2)
    expect(f.ctx.setSinkId).toHaveBeenLastCalledWith('dev2')
    expect(v.setSinkId).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('a sink the context rejects goes to elements outside the graph', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const f = fakeContext({ sinkRejects: true })
    const a = new OutputAudio(() => asCtx(f.ctx))
    const ok = fakeVideo()
    a.attach(asVideo(ok))
    f.ctx.createMediaElementSource.mockImplementationOnce(() => {
      throw new Error('InvalidStateError')
    })
    const bad = fakeVideo()
    a.attach(asVideo(bad))
    await a.setSink('dev')
    expect(bad.setSinkId).toHaveBeenCalledWith('dev')
    expect(ok.setSinkId).not.toHaveBeenCalled()
    warn.mockRestore()
  })

  it('a context without setSinkId leaves graph elements alone and warns', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const f = fakeContext({ noSinkId: true })
    const a = new OutputAudio(() => asCtx(f.ctx))
    const v = fakeVideo()
    a.attach(asVideo(v))
    await a.setSink('dev')
    expect(v.setSinkId).not.toHaveBeenCalled()
    expect(warn).toHaveBeenCalled()
    warn.mockRestore()
  })

  it('level reports the gain last set, or the volume of fallback elements', () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    expect(a.level).toBe(1)
    a.attach(asVideo(fakeVideo()))
    a.setGain(0.4)
    expect(a.level).toBe(0.4)
    a.setGain(7)
    expect(a.level).toBe(1) // no limiter: no boost
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const fb = new OutputAudio(() => {
      throw new Error('x')
    })
    const v = fakeVideo()
    fb.attach(asVideo(v))
    fb.setGain(0.3)
    expect(fb.level).toBe(0.3)
    warn.mockRestore()
  })

  it('boost reaches the gain node but a fallback element stays at volume 1', async () => {
    const f = fakeContext()
    // Boost needs the limiter in the graph.
    const a = new OutputAudio(() => asCtx(f.ctx), {
      limiterModuleUrl: 'limiter.worklet.js',
      makeLimiterNode: () => ({ ...f.makeNode(), port: {} }) as unknown as AudioWorkletNode
    })
    a.attach(asVideo(fakeVideo()))
    await new Promise((r) => setTimeout(r))
    a.setGain(1.5)
    expect(f.gainNode.gain.setTargetAtTime).toHaveBeenCalledWith(1.5, 12.5, 0.015)
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const fb = new OutputAudio(() => {
      throw new Error('x')
    })
    const v = fakeVideo()
    fb.attach(asVideo(v))
    fb.setGain(1.5)
    expect(v.volume).toBe(1)
    warn.mockRestore()
  })

  it('in fallback the sink always goes to the elements, also for later ones', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const a = new OutputAudio(() => {
      throw new Error('x')
    })
    const v1 = fakeVideo()
    a.attach(asVideo(v1))
    await a.setSink('dev')
    expect(v1.setSinkId).toHaveBeenCalledWith('dev')
    const v2 = fakeVideo()
    a.attach(asVideo(v2))
    expect(v2.setSinkId).toHaveBeenCalledWith('dev')
    warn.mockRestore()
  })

  it('a sink chosen before the first attach is applied to the new context', async () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    await a.setSink('dev')
    a.attach(asVideo(fakeVideo()))
    expect(f.ctx.setSinkId).toHaveBeenCalledWith('dev')
  })

  it('detach disconnects the element; close closes the context', () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    const v = fakeVideo()
    a.attach(asVideo(v))
    a.detach(asVideo(v))
    expect(f.sources[0].disconnect).toHaveBeenCalled()
    a.close()
    expect(f.ctx.close).toHaveBeenCalled()
  })
})

/** A hand-written AudioWorkletNode: records connections, exposes the port the worklet posts on. */
function fakeTapNode(): {
  connect: ReturnType<typeof vi.fn>
  disconnect: ReturnType<typeof vi.fn>
  port: {
    onmessage: ((e: { data: unknown }) => void) | null
    postMessage: ReturnType<typeof vi.fn>
  }
} {
  return { connect: vi.fn(), disconnect: vi.fn(), port: { onmessage: null, postMessage: vi.fn() } }
}

function tapSetup(opts: Parameters<typeof fakeContext>[0] = {}): {
  f: ReturnType<typeof fakeContext>
  a: OutputAudio
  node: ReturnType<typeof fakeTapNode>
  warnings: string[]
} {
  const f = fakeContext(opts)
  const node = fakeTapNode()
  const warnings: string[] = []
  const a = new OutputAudio(() => asCtx(f.ctx), {
    tapModuleUrl: 'omt-tap.worklet.js',
    makeTapNode: () => node as unknown as AudioWorkletNode,
    onWarning: (w) => warnings.push(w)
  })
  return { f, a, node, warnings }
}

const fakePort = (): { postMessage: ReturnType<typeof vi.fn> } => ({ postMessage: vi.fn() })
const asPort = (p: unknown): MessagePort => p as MessagePort

describe('OutputAudio sound plan', () => {
  it('a removed tap tells its worklet to stop, so no processor is left running', async () => {
    const { a, node } = tapSetup()
    await a.setPlan({ local: true, tap: true }, asPort(fakePort()))
    await a.setPlan({ local: true, tap: false }, null)
    expect(node.port.postMessage).toHaveBeenCalledWith('stop')
    expect(node.port.onmessage).toBeNull()
  })

  it('local:false, tap:false disconnects the gain from the destination', async () => {
    const { f, a } = tapSetup()
    a.attach(asVideo(fakeVideo()))
    await a.setPlan({ local: false, tap: false }, null)
    expect(f.gainNode.disconnect).toHaveBeenCalledWith(f.destination)
    expect(f.ctx.audioWorklet.addModule).not.toHaveBeenCalled()
  })

  it('local:true, tap:true keeps the destination and adds the worklet after the gain', async () => {
    const { f, a, node } = tapSetup()
    a.attach(asVideo(fakeVideo()))
    await a.setPlan({ local: true, tap: true }, asPort(fakePort()))
    expect(f.gainNode.disconnect).not.toHaveBeenCalled()
    expect(f.gainNode.connect).toHaveBeenCalledWith(f.destination)
    expect(f.ctx.audioWorklet.addModule).toHaveBeenCalledWith('omt-tap.worklet.js')
    expect(f.gainNode.connect).toHaveBeenCalledWith(node)
  })

  it('reconnects the destination when local turns back on', async () => {
    const { f, a } = tapSetup()
    a.attach(asVideo(fakeVideo()))
    await a.setPlan({ local: false, tap: false }, null)
    f.gainNode.connect.mockClear()
    await a.setPlan({ local: true, tap: false }, null)
    expect(f.gainNode.connect).toHaveBeenCalledWith(f.destination)
  })

  it('a plan set before the first attach is applied when the context opens', async () => {
    const { f, a } = tapSetup()
    await a.setPlan({ local: false, tap: false }, null)
    a.attach(asVideo(fakeVideo()))
    expect(f.gainNode.connect).not.toHaveBeenCalledWith(f.destination)
  })

  it('forwards the worklet blocks to the port, and to the newest port', async () => {
    const { a, node } = tapSetup()
    const p1 = fakePort()
    const p2 = fakePort()
    await a.setPlan({ local: false, tap: true }, asPort(p1))
    const block = { data: new Float32Array(960), samples: 480 }
    node.port.onmessage?.({ data: block })
    expect(p1.postMessage).toHaveBeenCalledWith(block)
    await a.setPlan({ local: false, tap: true }, asPort(p2))
    const block2 = { data: new Float32Array(960), samples: 480 }
    node.port.onmessage?.({ data: block2 })
    expect(p2.postMessage).toHaveBeenCalledWith(block2)
    expect(p1.postMessage).toHaveBeenCalledTimes(1)
  })

  it('drops blocks while there is no port', async () => {
    const { a, node } = tapSetup()
    await a.setPlan({ local: false, tap: true }, null)
    expect(() =>
      node.port.onmessage?.({ data: { data: new Float32Array(960), samples: 480 } })
    ).not.toThrow()
  })

  it('removes the worklet when tap turns off', async () => {
    const { f, a, node } = tapSetup()
    await a.setPlan({ local: true, tap: true }, asPort(fakePort()))
    await a.setPlan({ local: true, tap: false }, null)
    expect(f.gainNode.disconnect).toHaveBeenCalledWith(node)
    expect(node.disconnect).toHaveBeenCalled()
  })

  it('a worklet that fails to load reports no-sound once and local sound still works', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { f, a, warnings } = tapSetup({ moduleRejects: true })
    a.attach(asVideo(fakeVideo()))
    await a.setPlan({ local: true, tap: true }, asPort(fakePort()))
    await a.setPlan({ local: true, tap: true }, asPort(fakePort()))
    expect(warnings).toEqual(['no-sound'])
    expect(f.gainNode.disconnect).not.toHaveBeenCalled()
    expect(f.gainNode.connect).toHaveBeenCalledWith(f.destination)
    warn.mockRestore()
  })

  it('a fallback element is silent while local is off', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const a = new OutputAudio(() => {
      throw new Error('x')
    })
    const v = fakeVideo()
    a.attach(asVideo(v))
    a.setGain(0.5)
    await a.setPlan({ local: false, tap: false }, null)
    expect(v.volume).toBe(0)
    await a.setPlan({ local: true, tap: false }, null)
    expect(v.volume).toBe(0.5)
    warn.mockRestore()
  })
})

describe('OutputAudio.attachStream', () => {
  const asStream = (s: unknown): MediaStream => s as MediaStream
  it('connects a captured stream to the same gain once and detaches it', () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    const stream = { id: 's1' }
    expect(a.attachStream(asStream(stream))).toBe(true)
    expect(a.attachStream(asStream(stream))).toBe(true)
    expect(f.ctx.createMediaStreamSource).toHaveBeenCalledTimes(1)
    expect(f.sources[0].connect).toHaveBeenCalledWith(f.gainNode)
    // The same gain as element sound: one gain node in total.
    a.attach(asVideo(fakeVideo()))
    expect(f.ctx.createGain).toHaveBeenCalledTimes(1)
    a.detachStream(asStream(stream))
    expect(f.sources[0].disconnect).toHaveBeenCalled()
    // Attached again after a detach: a new source node.
    a.attachStream(asStream(stream))
    expect(f.ctx.createMediaStreamSource).toHaveBeenCalledTimes(2)
  })
  it('without Web Audio the stream is not attached (false)', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const a = new OutputAudio(() => {
      throw new Error('no audio')
    })
    expect(a.attachStream(asStream({ id: 's2' }))).toBe(false)
    warn.mockRestore()
  })
  it('close disconnects attached streams', () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    a.attachStream(asStream({ id: 's3' }))
    a.close()
    expect(f.sources[0].disconnect).toHaveBeenCalled()
  })
})

describe('OutputAudio PowerPoint sound (PCM port)', () => {
  function pcmSetup(opts: Parameters<typeof fakeContext>[0] = {}): {
    f: ReturnType<typeof fakeContext>
    a: OutputAudio
    node: {
      connect: ReturnType<typeof vi.fn>
      disconnect: ReturnType<typeof vi.fn>
      port: { postMessage: ReturnType<typeof vi.fn> }
    }
    made: number[]
  } {
    const f = fakeContext(opts)
    const node = { connect: vi.fn(), disconnect: vi.fn(), port: { postMessage: vi.fn() } }
    const made: number[] = []
    const a = new OutputAudio(() => asCtx(f.ctx), {
      pcmModuleUrl: 'pcm-source.worklet.js',
      makePcmNode: () => {
        made.push(1)
        return node as unknown as AudioWorkletNode
      }
    })
    return { f, a, node, made }
  }
  const port = (): MessagePort => ({ id: 'p' }) as unknown as MessagePort

  it('loads the worklet, feeds the shared gain and hands it the port', async () => {
    const { f, a, node } = pcmSetup()
    const p = port()
    expect(await a.setPcmPort(p)).toBe(true)
    expect(f.ctx.audioWorklet.addModule).toHaveBeenCalledWith('pcm-source.worklet.js')
    expect(node.connect).toHaveBeenCalledWith(f.gainNode)
    expect(node.port.postMessage).toHaveBeenCalledWith({ port: p }, [p])
  })
  it('a new port goes to the same worklet node; the module loads once', async () => {
    const { f, a, node, made } = pcmSetup()
    await a.setPcmPort(port())
    await a.setPcmPort(port())
    expect(made).toHaveLength(1)
    expect(f.ctx.audioWorklet.addModule).toHaveBeenCalledTimes(1)
    expect(node.port.postMessage).toHaveBeenCalledTimes(2)
  })
  it('a null port disconnects the worklet', async () => {
    const { a, node } = pcmSetup()
    await a.setPcmPort(port())
    expect(await a.setPcmPort(null)).toBe(true)
    expect(node.disconnect).toHaveBeenCalled()
  })
  it('a worklet that cannot load only loses the PowerPoint sound (false, no throw)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { a } = pcmSetup({ moduleRejects: true })
    expect(await a.setPcmPort(port())).toBe(false)
    warn.mockRestore()
  })
  it('without Web Audio there is no PowerPoint sound (false)', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const a = new OutputAudio(
      () => {
        throw new Error('no audio')
      },
      { pcmModuleUrl: 'x' }
    )
    expect(await a.setPcmPort(port())).toBe(false)
    warn.mockRestore()
  })
})

describe('OutputAudio limiter', () => {
  const flush = (): Promise<void> => new Promise((r) => setTimeout(r))

  function limiterSetup(opts: Parameters<typeof fakeContext>[0] = {}): {
    f: ReturnType<typeof fakeContext>
    a: OutputAudio
    limiter: ReturnType<ReturnType<typeof fakeContext>['makeNode']> & {
      port: { onmessage: ((e: { data: unknown }) => void) | null }
    }
    tap: ReturnType<typeof fakeTapNode>
    made: number[]
  } {
    const f = fakeContext({ analyser: true, ...opts })
    const limiter = { ...f.makeNode(), port: { onmessage: null } }
    const tap = fakeTapNode()
    const made: number[] = []
    const a = new OutputAudio(() => asCtx(f.ctx), {
      limiterModuleUrl: 'limiter.worklet.js',
      makeLimiterNode: () => {
        made.push(1)
        return limiter as unknown as AudioWorkletNode
      },
      tapModuleUrl: 'omt-tap.worklet.js',
      makeTapNode: () => tap as unknown as AudioWorkletNode
    })
    return { f, a, limiter, tap, made }
  }
  const lastTarget = (f: ReturnType<typeof fakeContext>): unknown[] | undefined =>
    f.gainNode.gain.setTargetAtTime.mock.calls.at(-1)

  it('setGain clamps to 0-4', async () => {
    const { f, a } = limiterSetup()
    a.attach(asVideo(fakeVideo()))
    await flush()
    a.setGain(9)
    expect(lastTarget(f)).toEqual([4, 12.5, 0.015])
    a.setGain(-1)
    expect(lastTarget(f)).toEqual([0, 12.5, 0.015])
  })

  it('the limiter sits between the gain and every consumer', async () => {
    const { f, a, limiter, tap } = limiterSetup()
    a.attach(asVideo(fakeVideo()))
    await a.setPlan({ local: true, tap: true }, asPort(fakePort()))
    await flush()
    expect([...f.gainNode.links]).toEqual([limiter])
    expect(limiter.links).toEqual(new Set([f.destination, tap, f.analyser]))
  })

  it('local:false disconnects the limiter from the destination', async () => {
    const { f, a, limiter } = limiterSetup()
    a.attach(asVideo(fakeVideo()))
    await flush()
    await a.setPlan({ local: false, tap: false }, null)
    expect(limiter.disconnect).toHaveBeenCalledWith(f.destination)
    expect(limiter.links.has(f.destination)).toBe(false)
    await a.setPlan({ local: true, tap: false }, null)
    expect(limiter.links.has(f.destination)).toBe(true)
  })

  it('a limiter module that fails to load clamps the gain to 1, sets limiterFailed, and sound still reaches the destination', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { f, a } = limiterSetup({ moduleRejects: true })
    a.attach(asVideo(fakeVideo()))
    await flush()
    expect(a.limiterFailed).toBe(true)
    a.setGain(3)
    expect(lastTarget(f)).toEqual([1, 12.5, 0.015])
    expect(f.gainNode.links.has(f.destination)).toBe(true)
    warn.mockRestore()
  })

  it('a limiter that loads late is inserted once and the gain target returns to the full value', async () => {
    const { f, a, limiter, made } = limiterSetup()
    let release = (): void => undefined
    f.ctx.audioWorklet.addModule.mockImplementationOnce(
      () => new Promise<void>((r) => (release = r))
    )
    a.attach(asVideo(fakeVideo()))
    a.setGain(3)
    // Not ready: no boost reaches the destination unlimited.
    expect(lastTarget(f)).toEqual([1, 12.5, 0.015])
    expect(f.gainNode.links.has(f.destination)).toBe(true)
    release()
    await flush()
    expect(made).toHaveLength(1)
    expect([...f.gainNode.links]).toEqual([limiter])
    expect(limiter.links.has(f.destination)).toBe(true)
    expect(lastTarget(f)).toEqual([3, 12.5, 0.015])
    expect(a.limiterFailed).toBe(false)
  })

  it('a failure half way through the move leaves every consumer on the gain only', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const { f, a, limiter, tap } = limiterSetup()
    let release = (): void => undefined
    f.ctx.audioWorklet.addModule.mockImplementationOnce(
      () => new Promise<void>((r) => (release = r))
    )
    a.attach(asVideo(fakeVideo()))
    await a.setPlan({ local: true, tap: true }, asPort(fakePort()))
    f.gainNode.disconnect.mockImplementation((to?: unknown) => {
      if (to === f.analyser) throw new Error('boom')
      if (to === undefined) f.gainNode.links.clear()
      else f.gainNode.links.delete(to)
    })
    release()
    await flush()
    expect(a.limiterFailed).toBe(true)
    expect(f.gainNode.links).toEqual(new Set([f.destination, tap, f.analyser]))
    expect(f.gainNode.links.has(limiter)).toBe(false)
    expect(limiter.links.size).toBe(0)
    a.setGain(3)
    expect(lastTarget(f)).toEqual([1, 12.5, 0.015])
    warn.mockRestore()
  })

  it('a rejection arriving after close and reopen does not mark the new context failed', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const first = fakeContext({ analyser: true })
    const second = fakeContext({ analyser: true })
    let reject = (): void => undefined
    first.ctx.audioWorklet.addModule.mockImplementationOnce(
      () => new Promise<void>((_, r) => (reject = () => r(new Error('late'))))
    )
    second.ctx.audioWorklet.addModule.mockImplementationOnce(() => new Promise<void>(() => {}))
    const ctxs = [first, second]
    const a = new OutputAudio(() => asCtx(ctxs.shift()!.ctx), {
      limiterModuleUrl: 'limiter.worklet.js'
    })
    a.attach(asVideo(fakeVideo()))
    a.close()
    a.attach(asVideo(fakeVideo()))
    reject()
    await flush()
    expect(a.limiterFailed).toBe(false)
    warn.mockRestore()
  })

  it('without a limiter configured the gain never exceeds 1', () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    a.attach(asVideo(fakeVideo()))
    a.setGain(3)
    expect(lastTarget(f)).toEqual([1, 12.5, 0.015])
    expect(a.limiterFailed).toBe(false)
  })

  const report = (prePeak: number, minGain: number, peak = [0, 0], squares = [0, 0]): object => ({
    prePeak,
    minGain,
    peak,
    squares,
    frames: 1920
  })

  it('levels() and signal() read a one-channel signal at the channel level, not half', async () => {
    const { f, a, limiter } = limiterSetup()
    a.attach(asVideo(fakeVideo()))
    await flush()
    f.analyser.samples = [0.25] // the mono downmix: must not be what the meter reads
    limiter.port.onmessage?.({ data: report(0.8, 1, [0.8, 0], [0.25 * 1920, 0]) })
    expect(a.levels().peak).toBe(0.8)
    expect(a.levels().rms).toBeCloseTo(0.5)
    expect(a.signal()).toBeCloseTo(0.5)
  })

  it('levels() returns the pre-limiter peak since the last call', async () => {
    const { a, limiter } = limiterSetup()
    a.attach(asVideo(fakeVideo()))
    await flush()
    limiter.port.onmessage?.({ data: report(2.5, 0.4) })
    limiter.port.onmessage?.({ data: report(1.1, 0.6) })
    const first = a.levels()
    expect(first.prePeak).toBe(2.5)
    expect(first.reduction).toBe(0.6)
    expect(a.levels().prePeak).toBe(0)
  })

  it('levels(true) keeps the pre-limiter peak for the next reader', async () => {
    const { a, limiter } = limiterSetup()
    a.attach(asVideo(fakeVideo()))
    await flush()
    limiter.port.onmessage?.({ data: report(2, 0.5) })
    expect(a.levels(true).prePeak).toBe(2)
    expect(a.levels().prePeak).toBe(2)
    expect(a.levels().prePeak).toBe(0)
  })

  it('levels() is all zero without a context', () => {
    const a = new OutputAudio(() => asCtx(fakeContext().ctx))
    expect(a.levels()).toEqual({ rms: 0, peak: 0, prePeak: 0, reduction: 1 })
  })

  it('a fallback element volume never exceeds 1 even at gain 4', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const a = new OutputAudio(() => {
      throw new Error('x')
    })
    const v = fakeVideo()
    a.attach(asVideo(v))
    a.setGain(4)
    expect(v.volume).toBe(1)
    warn.mockRestore()
  })

  it('close releases the limiter and its port handler', async () => {
    const { a, limiter } = limiterSetup()
    a.attach(asVideo(fakeVideo()))
    await flush()
    a.close()
    expect(limiter.port.onmessage).toBeNull()
    expect(a.levels().reduction).toBe(1)
  })
})

describe('findMonitor', () => {
  const dev = (
    deviceId: string,
    label: string,
    kind = 'audioinput'
  ): { deviceId: string; label: string; kind: string } => ({ deviceId, label, kind })

  it('finds the audio input of the private LibreOffice sink', () => {
    expect(
      findMonitor([
        dev('default', 'Default'),
        dev('a', 'Built-in Audio'),
        dev('m', 'pptshare_lo_input')
      ])
    ).toBe('m')
  })

  it('ignores outputs and returns null when the sink is not there', () => {
    expect(findMonitor([dev('o', 'pptshare_lo', 'audiooutput')])).toBeNull()
    expect(findMonitor([dev('a', 'Built-in Audio')])).toBeNull()
    expect(findMonitor([])).toBeNull()
  })
})

describe('OutputAudio idle', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())
  // eslint-disable-next-line @typescript-eslint/explicit-function-return-type -- the inferred fake is the point
  const pcmNode = () => ({
    connect: vi.fn(),
    disconnect: vi.fn(),
    port: { postMessage: vi.fn(), onmessage: null as ((e: { data: unknown }) => void) | null }
  })

  it('suspends the context a while after the last sound source goes, and resumes for the next video', () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    const v = fakeVideo()
    a.attach(asVideo(v))
    vi.advanceTimersByTime(IDLE_SUSPEND_MS * 2)
    expect(f.ctx.suspend).not.toHaveBeenCalled() // a video is attached
    a.detach(asVideo(v))
    vi.advanceTimersByTime(IDLE_SUSPEND_MS - 1)
    expect(f.ctx.suspend).not.toHaveBeenCalled()
    vi.advanceTimersByTime(1)
    expect(f.ctx.suspend).toHaveBeenCalledTimes(1)
    expect(a.idle).toBe(true)
    // The next video wakes it at attach, before it plays: its first sound is not lost.
    a.attach(asVideo(a.reuse()!))
    expect(f.ctx.resume).toHaveBeenCalled()
    expect(a.idle).toBe(false)
  })

  it('a source that comes back before the delay keeps the context running', () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    const v = fakeVideo()
    a.attach(asVideo(v))
    a.detach(asVideo(v))
    vi.advanceTimersByTime(IDLE_SUSPEND_MS / 2)
    a.attach(asVideo(a.reuse()!))
    vi.advanceTimersByTime(IDLE_SUSPEND_MS * 2)
    expect(f.ctx.suspend).not.toHaveBeenCalled()
  })

  it('never suspends while the OMT/NDI tap runs (receivers get continuous sound)', async () => {
    const { f, a } = tapSetup()
    await a.setPlan({ local: true, tap: true }, asPort(fakePort()))
    vi.advanceTimersByTime(IDLE_SUSPEND_MS * 2)
    expect(f.ctx.suspend).not.toHaveBeenCalled()
    await a.setPlan({ local: true, tap: false }, null)
    vi.advanceTimersByTime(IDLE_SUSPEND_MS)
    expect(f.ctx.suspend).toHaveBeenCalledTimes(1)
  })

  it('PowerPoint sound wakes a suspended context and keeps it running while it flows', async () => {
    const f = fakeContext()
    const node = pcmNode()
    const a = new OutputAudio(() => asCtx(f.ctx), {
      pcmModuleUrl: 'pcm-source.worklet.js',
      makePcmNode: () => node as unknown as AudioWorkletNode
    })
    await a.setPcmPort({ id: 'p' } as unknown as MessagePort)
    vi.advanceTimersByTime(IDLE_SUSPEND_MS)
    expect(f.ctx.suspend).toHaveBeenCalledTimes(1) // a port but no sound yet
    f.ctx.resume.mockClear()
    node.port.onmessage?.({ data: 'pcm:on' })
    expect(f.ctx.resume).toHaveBeenCalledTimes(1)
    vi.advanceTimersByTime(IDLE_SUSPEND_MS * 2)
    expect(f.ctx.suspend).toHaveBeenCalledTimes(1)
    node.port.onmessage?.({ data: 'pcm:off' })
    vi.advanceTimersByTime(IDLE_SUSPEND_MS)
    expect(f.ctx.suspend).toHaveBeenCalledTimes(2)
  })

  it('an idle output reads silence and tells listeners when it wakes or sleeps', () => {
    const f = fakeContext()
    const a = new OutputAudio(() => asCtx(f.ctx))
    const seen: boolean[] = []
    const off = a.onIdle((i) => seen.push(i))
    const v = fakeVideo()
    a.attach(asVideo(v))
    a.detach(asVideo(v))
    vi.advanceTimersByTime(IDLE_SUSPEND_MS)
    expect(a.signal()).toBe(0)
    a.attach(asVideo(a.reuse()!))
    off()
    a.detach(asVideo(v))
    vi.advanceTimersByTime(IDLE_SUSPEND_MS)
    expect(seen).toEqual([true, false])
  })
})
