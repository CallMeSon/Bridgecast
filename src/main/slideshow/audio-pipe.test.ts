import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest'
import { initialState, type ProgramState } from '../../shared/program'
import type { PptSessionSound } from '../../shared/audio-levels'
import {
  PCM_FRAMES,
  PcmBlocker,
  PcmFanout,
  PcmPipe,
  SlideSound,
  sessionSound,
  soundWanted,
  webPageSound,
  webSoundWanted,
  type PipeSocket,
  type PortLike
} from './audio-pipe'
import { DEFAULT_AUDIO } from '../../shared/settings'

/** Interleaved little-endian float32 frames: frame i is (l(i), r(i)). */
function pcm(frames: number, l = (i: number) => i, r = (i: number) => -i): Buffer {
  const b = Buffer.alloc(frames * 8)
  for (let i = 0; i < frames; i++) {
    b.writeFloatLE(l(i), i * 8)
    b.writeFloatLE(r(i), i * 8 + 4)
  }
  return b
}

/** PowerPoint owns the deck sound off Linux only: pin the platform these expectations are for. */
function onWindows(): void {
  const real = process.platform
  beforeEach(() => Object.defineProperty(process, 'platform', { value: 'win32' }))
  afterEach(() => Object.defineProperty(process, 'platform', { value: real }))
}

describe('PcmBlocker', () => {
  it('turns the interleaved pipe bytes into planar 10 ms blocks (left then right)', () => {
    const b = new PcmBlocker()
    const out = b.push(pcm(PCM_FRAMES))
    expect(out).toHaveLength(1)
    expect(out[0].samples).toBe(480)
    expect(out[0].data).toHaveLength(960)
    expect(out[0].data[0]).toBe(0)
    expect(out[0].data[5]).toBe(5)
    expect(out[0].data[480]).toBe(-0)
    expect(out[0].data[485]).toBe(-5)
  })
  it('keeps partial blocks and bytes that split a sample between chunks', () => {
    const b = new PcmBlocker()
    const all = pcm(
      PCM_FRAMES * 2 + 100,
      (i) => i + 0.5,
      (i) => -(i + 0.5)
    )
    const got = [
      ...b.push(all.subarray(0, 3)),
      ...b.push(all.subarray(3, 3842)),
      ...b.push(all.subarray(3842))
    ]
    expect(got).toHaveLength(2)
    expect(got[1].data[0]).toBe(480.5)
    expect(got[1].data[959]).toBe(-959.5)
  })
  it('works on a Buffer that is a view into a larger pool (odd byteOffset)', () => {
    const pool = Buffer.alloc(3 + PCM_FRAMES * 8)
    pcm(PCM_FRAMES).copy(pool, 3)
    const out = new PcmBlocker().push(pool.subarray(3))
    expect(out[0].data[7]).toBe(7)
  })
  it('reset drops a half block (a new connection starts on a frame boundary)', () => {
    const b = new PcmBlocker()
    b.push(pcm(100))
    b.reset()
    expect(b.push(pcm(PCM_FRAMES))).toHaveLength(1)
  })
})

class FakeSocket implements PipeSocket {
  handlers: Record<string, ((a?: unknown) => void)[]> = {}
  destroyed = false
  on(ev: 'data', cb: (chunk: Uint8Array) => void): this
  on(ev: 'error', cb: (err: Error) => void): this
  on(ev: 'close', cb: () => void): this
  on(ev: string, cb: (a: never) => void): this {
    ;(this.handlers[ev] ??= []).push(cb as (a?: unknown) => void)
    return this
  }
  destroy(): void {
    this.destroyed = true
  }
  emit(ev: string, a?: unknown): void {
    for (const h of this.handlers[ev] ?? []) h(a)
  }
}

describe('PcmPipe', () => {
  beforeEach(() => vi.useFakeTimers())
  afterEach(() => vi.useRealTimers())

  function setup(): { pipe: PcmPipe; sockets: FakeSocket[]; paths: string[]; blocks: number[] } {
    const sockets: FakeSocket[] = []
    const paths: string[] = []
    const blocks: number[] = []
    const pipe = new PcmPipe({
      connect: (p) => {
        paths.push(p)
        const s = new FakeSocket()
        sockets.push(s)
        return s
      },
      onBlock: (b) => blocks.push(b.samples),
      retryMs: 500
    })
    return { pipe, sockets, paths, blocks }
  }

  it('connects to the named pipe and forwards blocks', () => {
    const { pipe, sockets, paths, blocks } = setup()
    pipe.open('\\\\.\\pipe\\pptshare-audio-7')
    expect(paths).toEqual(['\\\\.\\pipe\\pptshare-audio-7'])
    sockets[0].emit('data', pcm(PCM_FRAMES * 2))
    expect(blocks).toEqual([480, 480])
  })
  it('reconnects after the pipe closes or fails (the bridge serves it again), until closed', () => {
    const { pipe, sockets, paths } = setup()
    pipe.open('p')
    sockets[0].emit('error', new Error('ENOENT'))
    sockets[0].emit('close')
    expect(paths).toHaveLength(1)
    vi.advanceTimersByTime(500)
    expect(paths).toHaveLength(2) // one retry for error+close together
    sockets[1].emit('close')
    pipe.open(null)
    vi.advanceTimersByTime(5000)
    expect(paths).toHaveLength(2)
    expect(sockets[1].destroyed).toBe(true)
  })
  it('opening another path drops the old connection and ignores its late data', () => {
    const { pipe, sockets, blocks } = setup()
    pipe.open('a')
    pipe.open('b')
    expect(sockets[0].destroyed).toBe(true)
    sockets[0].emit('data', pcm(PCM_FRAMES))
    expect(blocks).toEqual([])
    sockets[1].emit('data', pcm(PCM_FRAMES))
    expect(blocks).toEqual([480])
  })
  it('opening the path already open keeps the connection', () => {
    const { pipe, paths } = setup()
    pipe.open('a')
    pipe.open('a')
    expect(paths).toHaveLength(1)
  })
  it('a connect that throws is retried, not fatal', () => {
    let n = 0
    const pipe = new PcmPipe({
      connect: () => {
        n++
        throw new Error('no pipe')
      },
      onBlock: () => {},
      retryMs: 100
    })
    pipe.open('a')
    vi.advanceTimersByTime(250)
    expect(n).toBeGreaterThan(1)
    pipe.open(null)
  })
})

class FakePort implements PortLike {
  sent: { data: Float32Array; samples: number }[] = []
  closed = false
  throws = false
  postMessage(m: { data: Float32Array; samples: number }): void {
    if (this.throws) throw new Error('closed')
    this.sent.push(m)
  }
  close(): void {
    this.closed = true
  }
}

describe('PcmFanout', () => {
  const block = { data: new Float32Array(960), samples: 480 }
  it('posts a block to every window port while sound is wanted', () => {
    const f = new PcmFanout()
    const a = new FakePort()
    const b = new FakePort()
    f.add(1, a)
    f.add(2, b)
    f.setWanted(true)
    f.post(block)
    expect(a.sent).toHaveLength(1)
    expect(b.sent).toHaveLength(1)
  })
  it('drops blocks while no native slide is on air', () => {
    const f = new PcmFanout()
    const a = new FakePort()
    f.add(1, a)
    f.post(block)
    f.setWanted(true)
    f.setWanted(false)
    f.post(block)
    expect(a.sent).toHaveLength(0)
  })
  it('a new port for a window replaces and closes the old one; remove closes', () => {
    const f = new PcmFanout()
    const a = new FakePort()
    const b = new FakePort()
    f.add(1, a)
    f.add(1, b)
    expect(a.closed).toBe(true)
    f.remove(1)
    expect(b.closed).toBe(true)
    expect(f.size).toBe(0)
  })
  it('a port that throws is dropped without hurting the others', () => {
    const f = new PcmFanout()
    const bad = new FakePort()
    bad.throws = true
    const ok = new FakePort()
    f.add(1, bad)
    f.add(2, ok)
    f.setWanted(true)
    f.post(block)
    f.post(block)
    expect(ok.sent).toHaveLength(2)
    expect(f.size).toBe(1)
  })
})

describe('soundWanted', () => {
  const shown = { deckId: 'd', index: 0, file: '001.png' }
  const st = (over: Partial<ProgramState> = {}): ProgramState => ({ ...initialState, ...over })
  it('only while a native deck is the slide on air', () => {
    expect(soundWanted(st({ shown: { ...shown, playback: 'native' } }))).toBe(true)
    expect(soundWanted(st({ shown: { ...shown, playback: 'images' } }))).toBe(false)
    expect(soundWanted(st({ shown: { ...shown, playback: 'vector' } }))).toBe(false)
    expect(soundWanted(st({ shown: { ...shown } }))).toBe(false)
    expect(soundWanted(st())).toBe(false)
  })
  it('not while Black or a KV with an image covers it; Freeze and a KV without an image do not', () => {
    const shownNative = { ...shown, playback: 'native' as const }
    expect(soundWanted(st({ shown: shownNative, black: true }))).toBe(false)
    expect(soundWanted(st({ shown: shownNative, kv: true, kvUrl: 'slide://kv/k.png' }))).toBe(false)
    expect(soundWanted(st({ shown: shownNative, kv: true, kvUrl: null }))).toBe(true)
    expect(soundWanted(st({ shown: shownNative, frozen: true }))).toBe(true)
  })
})

describe('sessionSound', () => {
  onWindows()
  const shown = { deckId: 'd', index: 0, file: '001.png', playback: 'native' as const }
  const audio = { ...DEFAULT_AUDIO }
  it('applies deck times master capped at 100% and deck/master mute', () => {
    const s = (volume: number, muted = false): ProgramState => ({
      ...initialState,
      shown: { ...shown, audio: { volume, muted } }
    })
    expect(sessionSound(s(30), audio)).toEqual({ volume: 0.3, muted: false })
    expect(sessionSound(s(50), { ...audio, masterVolume: 80 })).toEqual({
      volume: 0.4,
      muted: false
    })
    expect(sessionSound(s(250), audio)).toEqual({ volume: 1, muted: false })
    expect(sessionSound(s(60, true), audio)).toEqual({ volume: 0.6, muted: true })
    expect(sessionSound(s(60), { ...audio, muted: true })).toEqual({ volume: 0.6, muted: true })
  })
  it('mutes while Black or a KV with an image covers the slide, and unmutes after', () => {
    const base = { ...initialState, shown: { ...shown, audio: { volume: 40, muted: false } } }
    expect(sessionSound({ ...base, black: true }, audio)).toEqual({ volume: 0.4, muted: true })
    expect(sessionSound({ ...base, kv: true, kvUrl: 'slide://kv/k.png' }, audio)).toEqual({
      volume: 0.4,
      muted: true
    })
    expect(sessionSound(base, audio)).toEqual({ volume: 0.4, muted: false })
  })
  it('a KV without an image and Freeze keep sound unmuted', () => {
    expect(sessionSound({ ...initialState, shown, kv: true, kvUrl: null }, audio)).toEqual({
      volume: 1,
      muted: false
    })
    expect(sessionSound({ ...initialState, shown, frozen: true }, audio)).toEqual({
      volume: 1,
      muted: false
    })
  })
  it('is null (restore) when no native deck is live', () => {
    expect(sessionSound(initialState, audio)).toBeNull()
    expect(
      sessionSound({ ...initialState, shown: { ...shown, playback: 'images' } }, audio)
    ).toBeNull()
  })
})

describe('SlideSound', () => {
  onWindows()
  const native = { deckId: 'd', index: 0, file: '001.png', playback: 'native' as const }
  const live = (volume = 100, muted = false): ProgramState => ({
    ...initialState,
    shown: { ...native, audio: { volume, muted } }
  })
  const COPY = "PowerPoint sound plays on this PC's default device only."

  function setup(): {
    sound: SlideSound
    sockets: FakeSocket[]
    ports: FakePort[]
    sounds: (PptSessionSound | null)[]
    notes: (string | null)[]
    routes: string[]
  } {
    const sockets: FakeSocket[] = []
    const sounds: (PptSessionSound | null)[] = []
    const notes: (string | null)[] = []
    const routes: string[] = []
    const sound = new SlideSound({
      connect: () => {
        const s = new FakeSocket()
        sockets.push(s)
        return s
      },
      setSound: async (v) => void sounds.push(v),
      onNote: (n) => notes.push(n),
      onRoute: (m) => routes.push(m)
    })
    const ports = [new FakePort()]
    sound.fanout.add(1, ports[0])
    return { sound, sockets, ports, sounds, notes, routes }
  }

  it('reports the route only when the mode changes', () => {
    const { sound, routes } = setup()
    sound.engineAudio({ mode: 'fallback', pipe: null, note: null })
    sound.engineAudio({ mode: 'fallback', pipe: null, note: null })
    expect(routes).toEqual(['fallback'])
    sound.engineAudio({ mode: 'pipe', pipe: 'p', note: null })
    expect(routes).toEqual(['fallback', 'pipe'])
  })

  it('pipe mode: reads the pipe, sets PowerPoint session sound, and restores on off air', () => {
    const { sound, sockets, ports, sounds, notes } = setup()
    sound.engineAudio({ mode: 'pipe', pipe: 'p', note: null })
    sound.program(live(30), DEFAULT_AUDIO)
    sockets[0].emit('data', pcm(PCM_FRAMES))
    expect(ports[0].sent).toHaveLength(1)
    expect(sounds).toEqual([{ volume: 0.3, muted: false }])
    expect(notes.at(-1) ?? null).toBeNull()
    sound.program(initialState, DEFAULT_AUDIO)
    sockets[0].emit('data', pcm(PCM_FRAMES))
    expect(ports[0].sent).toHaveLength(1)
    expect(sounds).toEqual([{ volume: 0.3, muted: false }, null])
  })
  it('fallback (no pipe): no connection; deck x master goes to PowerPoint and the default-device copy shows', () => {
    const { sound, sockets, sounds, notes } = setup()
    sound.engineAudio({ mode: 'fallback', pipe: null, note: null })
    sound.program(live(50), { ...DEFAULT_AUDIO, masterVolume: 80 })
    expect(sockets).toHaveLength(0)
    expect(sounds).toEqual([{ volume: 0.4, muted: false }])
    expect(notes.at(-1)).toBe(COPY)
  })
  it('pipe mode: Black and KV stop the forwarded sound and mute the session, then resume after', () => {
    const { sound, sockets, ports, sounds } = setup()
    sound.engineAudio({ mode: 'pipe', pipe: 'p', note: null })
    sound.program(live(50), DEFAULT_AUDIO)
    sound.program({ ...live(50), black: true }, DEFAULT_AUDIO)
    sockets[0].emit('data', pcm(PCM_FRAMES))
    expect(ports[0].sent).toHaveLength(0)
    sound.program({ ...live(50), kv: true, kvUrl: 'slide://kv/k.png' }, DEFAULT_AUDIO)
    sockets[0].emit('data', pcm(PCM_FRAMES))
    expect(ports[0].sent).toHaveLength(0)
    sound.program(live(50), DEFAULT_AUDIO)
    sockets[0].emit('data', pcm(PCM_FRAMES))
    expect(ports[0].sent).toHaveLength(1)
    expect(sounds).toEqual([
      { volume: 0.5, muted: false },
      { volume: 0.5, muted: true },
      { volume: 0.5, muted: false }
    ])
  })
  it('fallback: muted on Black or KV, then unmuted again', () => {
    const { sound, sounds } = setup()
    sound.engineAudio({ mode: 'fallback', pipe: null, note: null })
    sound.program(live(50), DEFAULT_AUDIO)
    sound.program({ ...live(50), black: true }, DEFAULT_AUDIO)
    sound.program(live(50), DEFAULT_AUDIO)
    sound.program({ ...live(50), kv: true, kvUrl: 'slide://kv/k.png' }, DEFAULT_AUDIO)
    sound.program({ ...live(50), kv: true, kvUrl: null }, DEFAULT_AUDIO)
    expect(sounds).toEqual([
      { volume: 0.5, muted: false },
      { volume: 0.5, muted: true },
      { volume: 0.5, muted: false },
      { volume: 0.5, muted: true },
      { volume: 0.5, muted: false }
    ])
  })
  it('sends only when volume or mute changes, and applies deck and master mute', () => {
    const { sound, sounds } = setup()
    sound.engineAudio({ mode: 'pipe', pipe: 'p', note: null })
    sound.program(live(50), DEFAULT_AUDIO)
    sound.program(live(50), DEFAULT_AUDIO)
    sound.program(live(50, true), DEFAULT_AUDIO)
    sound.program(live(50, false), { ...DEFAULT_AUDIO, muted: true })
    sound.program(live(50, false), DEFAULT_AUDIO)
    expect(sounds).toEqual([
      { volume: 0.5, muted: false },
      { volume: 0.5, muted: true },
      { volume: 0.5, muted: false }
    ])
  })
  it('a foreign PowerPoint (device) keeps the copy, sets session sound on air, and restores off air', () => {
    const { sound, sounds, notes } = setup()
    sound.engineAudio({ mode: 'device', pipe: null, note: COPY })
    sound.program(live(30), DEFAULT_AUDIO)
    sound.program(initialState, DEFAULT_AUDIO)
    expect(sounds).toEqual([{ volume: 0.3, muted: false }, null])
    expect(notes).toEqual([COPY, null])
  })
  it('the copy only shows while a native slide is on air, and clears when the engine stops', () => {
    const { sound, notes } = setup()
    sound.engineAudio({ mode: 'fallback', pipe: null, note: null })
    sound.program(initialState, DEFAULT_AUDIO)
    expect(notes.at(-1) ?? null).toBeNull()
    sound.program(live(), DEFAULT_AUDIO)
    expect(notes.at(-1)).toBe(COPY)
    sound.engineAudio({ mode: 'none', pipe: null, note: null })
    expect(notes.at(-1)).toBeNull()
  })
  it('a setSound failure never throws', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
    const sound = new SlideSound({
      connect: () => new FakeSocket(),
      setSound: () => Promise.reject(new Error('bridge gone')),
      onNote: () => {},
      onRoute: () => {}
    })
    sound.engineAudio({ mode: 'fallback', pipe: null, note: null })
    expect(() => sound.program(live(), DEFAULT_AUDIO)).not.toThrow()
    await Promise.resolve()
    warn.mockRestore()
  })
  it('a mode change to none closes the pipe', () => {
    const { sound, sockets } = setup()
    sound.engineAudio({ mode: 'pipe', pipe: 'p', note: null })
    sound.engineAudio({ mode: 'none', pipe: null, note: null })
    expect(sockets[0].destroyed).toBe(true)
  })

  it('a web deck on air reads the web pipe through the same gain node', () => {
    const { sound, sockets, ports } = setup()
    const web = webLive()
    sound.setWebPipe('\\\\.\\pipe\\web-audio-1-2')
    sound.program(web, DEFAULT_AUDIO)
    expect(sockets).toHaveLength(1)
    sockets[0].emit('data', pcm(PCM_FRAMES))
    expect(ports[0].sent).toHaveLength(1)
  })

  it('switching from a web deck to a native one closes the old reader and opens the other', () => {
    const { sound, sockets } = setup()
    sound.setWebPipe('web-pipe')
    sound.program(webLive(), DEFAULT_AUDIO)
    sound.program(live(), DEFAULT_AUDIO)
    expect(sockets[0].destroyed).toBe(true)
    sockets[0].emit('data', pcm(PCM_FRAMES))
    expect(sockets).toHaveLength(1) // no PowerPoint pipe yet in `none` mode
    sound.engineAudio({ mode: 'pipe', pipe: 'ppt-pipe', note: null })
    expect(sockets).toHaveLength(2)
    expect(sockets[1].destroyed).toBe(false)
  })

  it('a web page covered by Black or a KV forwards nothing, and resumes after', () => {
    const { sound, sockets, ports } = setup()
    sound.setWebPipe('web-pipe')
    sound.program(webLive(), DEFAULT_AUDIO)
    sound.program({ ...webLive(), black: true }, DEFAULT_AUDIO)
    sockets[0].emit('data', pcm(PCM_FRAMES))
    expect(ports[0].sent).toHaveLength(0)
    sound.program(webLive(), DEFAULT_AUDIO)
    sockets[0].emit('data', pcm(PCM_FRAMES))
    expect(ports[0].sent).toHaveLength(1)
  })

  it('clearing the web pipe stops forwarding', () => {
    const { sound, sockets, ports } = setup()
    sound.setWebPipe('web-pipe')
    sound.program(webLive(), DEFAULT_AUDIO)
    sound.setWebPipe(null)
    expect(sockets[0].destroyed).toBe(true)
    sockets[0].emit('data', pcm(PCM_FRAMES))
    expect(ports[0].sent).toHaveLength(0)
  })

  function webLive(): ProgramState {
    return {
      ...initialState,
      shown: { deckId: 'w', index: 0, file: '001.png', web: { deckId: 'w' } }
    } as ProgramState
  }
})

describe('webSoundWanted', () => {
  const web = {
    deckId: 'w',
    index: 0,
    file: '001.png',
    web: { deckId: 'w' }
  } as const
  const st = (over: Partial<ProgramState> = {}): ProgramState =>
    ({ ...initialState, shown: web, ...over }) as ProgramState
  it('only while a web deck is the slide on air', () => {
    expect(webSoundWanted(st())).toBe(true)
    expect(webSoundWanted(initialState)).toBe(false)
    expect(
      webSoundWanted({ ...initialState, shown: { deckId: 'd', index: 0, file: '001.png' } })
    ).toBe(false)
  })
  it('not while Black or a KV with an image covers it; a KV without an image does not', () => {
    expect(webSoundWanted(st({ black: true }))).toBe(false)
    expect(webSoundWanted(st({ kv: true, kvUrl: 'slide://kv/k.png' }))).toBe(false)
    expect(webSoundWanted(st({ kv: true, kvUrl: null }))).toBe(true)
    expect(webSoundWanted(st({ frozen: true }))).toBe(true)
  })
})

describe('webPageSound', () => {
  const on = (over: Partial<ProgramState> = {}, audio = { volume: 100, muted: false }): ProgramState =>
    ({
      ...initialState,
      shown: { deckId: 'w', index: 0, file: '001.png', web: { deckId: 'w' }, audio },
      ...over
    }) as ProgramState
  const master = { ...DEFAULT_AUDIO, masterVolume: 50 }
  it('is the deck level times the master, audible while the page is on air and Freeze', () => {
    expect(webPageSound(on({}, { volume: 50, muted: false }), master)).toEqual({
      volume: 0.25,
      muted: false
    })
    expect(webPageSound(on({ frozen: true }), master).muted).toBe(false)
  })
  it('is silent for deck or master Mute, volume 0, Black and the KV', () => {
    const silent = [
      webPageSound(on({}, { volume: 100, muted: true }), master),
      webPageSound(on(), { ...master, muted: true }),
      webPageSound(on({}, { volume: 0, muted: false }), master),
      webPageSound(on(), { ...master, masterVolume: 0 }),
      webPageSound(on({ black: true }), master),
      webPageSound(on({ kv: true, kvUrl: 'slide://kv/k.png' }), master)
    ]
    expect(silent.map((s) => s.muted)).toEqual(silent.map(() => true))
  })
})
