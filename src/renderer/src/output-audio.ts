import { rms } from '../../shared/audio-meter'

/** What the meters read: post-limiter rms and peak, pre-limiter peak, lowest limiter gain (1 = none). */
export interface OutputLevels {
  rms: number
  peak: number
  prePeak: number
  reduction: number
}

/** AudioContext.setSinkId is not in every lib.dom version. */
type SinkContext = AudioContext & { setSinkId?: (id: string) => Promise<void> }
type SinkElement = HTMLVideoElement & { setSinkId?: (id: string) => Promise<void> }

/** The tap's sample rate: OMT carries 48 kHz sound. */
export const TAP_SAMPLE_RATE = 48000

export interface OutputAudioOptions {
  /** URL of the bundled `omt-tap.worklet` module. */
  tapModuleUrl?: string
  /** Builds the tap node; tests pass a fake. */
  makeTapNode?: (ctx: AudioContext) => AudioWorkletNode
  /** URL of the bundled `pcm-source.worklet` module (PowerPoint's sound). */
  pcmModuleUrl?: string
  /** Builds the PowerPoint sound node; tests pass a fake. */
  makePcmNode?: (ctx: AudioContext) => AudioWorkletNode
  /** URL of the bundled `limiter.worklet` module. */
  limiterModuleUrl?: string
  /** Builds the limiter node; tests pass a fake. */
  makeLimiterNode?: (ctx: AudioContext) => AudioWorkletNode
  /** Reports a problem the operator should see (once per kind). */
  onWarning?: (w: 'no-sound') => void
}

/**
 * The capture source of LibreOffice's sound: an audio input whose label contains `pptshare_lo`
 * (the remap source on the private sink's monitor, see `PulseSink`), or null when it is not there.
 */
export function findMonitor(
  devices: { deviceId: string; label: string; kind: string }[]
): string | null {
  return (
    devices.find((d) => d.kind === 'audioinput' && d.label.toLowerCase().includes('pptshare_lo'))
      ?.deviceId ?? null
  )
}

/** What this window does with the sound: play it here, and/or tap it for OMT. */
export interface SoundPlan {
  local: boolean
  tap: boolean
}

/** Highest gain: a deck boosted to 400%. */
export const MAX_GAIN = 4

/**
 * Nothing can make a sound (no video, web page, PowerPoint sound or network tap) for this long:
 * the context is suspended until the next source, so an idle window does no audio work.
 */
export const IDLE_SUSPEND_MS = 2000

/** Time constant of a gain change: fast enough to feel instant, slow enough not to click. */
const GAIN_TIME_CONSTANT = 0.015

/**
 * The output window's video sound, routed through one GainNode so the deck and
 * master volume apply to all of it (and later sources can connect to the same
 * node). An element can only ever have one source node, and Chromium keeps that
 * node and its element alive as long as the context: detached elements are
 * therefore reused (`reuse`), never dropped.
 *
 * Sound never depends on this working: without an AudioContext, or when an
 * element cannot be connected, that element falls back to `element.volume` and
 * its own `setSinkId`, and the video keeps playing.
 */
export class OutputAudio {
  /** True when Web Audio is not usable and `element.volume` is used instead. */
  fallback = false
  /** True when the limiter module did not load: the gain is then capped at 1 (no boost). */
  limiterFailed = false

  private ctx: SinkContext | null = null
  private node: GainNode | null = null
  private gain = 1
  private sink = ''
  private readonly routed = new WeakMap<HTMLVideoElement, string>()
  private readonly sources = new Map<HTMLVideoElement, MediaElementAudioSourceNode | null>()
  private elementNodes = new WeakMap<HTMLVideoElement, MediaElementAudioSourceNode>()
  /** Detached elements, ready for the next video. */
  private readonly spare: HTMLVideoElement[] = []
  private readonly streams = new Map<MediaStream, MediaStreamAudioSourceNode>()

  private plan: SoundPlan = { local: true, tap: false }
  private port: MessagePort | null = null
  private localOn = false
  private tapNode: AudioWorkletNode | null = null
  private tapSink: GainNode | null = null
  private tapLoad: Promise<boolean> | null = null
  private tapFailed = false
  private pcmNode: AudioWorkletNode | null = null
  private pcmLoad: Promise<boolean> | null = null
  private pcmPort: MessagePort | null = null
  private analyser: AnalyserNode | null = null
  private block: Float32Array<ArrayBuffer> | null = null
  /** Set once the limiter is in the graph; until then everything connects to the gain node. */
  private limiterNode: AudioWorkletNode | null = null
  private prePeak = 0
  private reduction = 1
  /** Post-limiter level of the last report, loudest channel. */
  private post = { rms: 0, peak: 0 }
  /** PowerPoint's sound is flowing (the worklet says 'pcm:on' / 'pcm:off'). */
  private pcmActive = false
  private idleTimer: ReturnType<typeof setTimeout> | null = null
  private sleeping = false
  private readonly idleListeners = new Set<(idle: boolean) => void>()

  constructor(
    private readonly create: () => AudioContext = () =>
      new AudioContext({ sampleRate: TAP_SAMPLE_RATE }),
    private readonly opts: OutputAudioOptions = {}
  ) {}

  /**
   * Sets where the sound goes. `local` connects the gain to the speakers,
   * `tap` sends 10 ms planar blocks `{ data, samples: 480 }` to `port` for OMT.
   * A failing worklet only loses the tap (warning 'no-sound' once); local sound
   * is unaffected.
   */
  async setPlan(p: SoundPlan, port: MessagePort | null): Promise<void> {
    this.plan = p
    this.port = port
    if (!this.ctx && !this.fallback && p.tap) this.open()
    this.applyLocal()
    if (!p.tap) {
      this.removeTap()
      return
    }
    if (!this.ctx || !this.node || this.tapFailed) return
    this.resume()
    if (this.tapNode) return
    this.tapLoad ??= this.loadTap()
    if (await this.tapLoad) this.addTap()
  }

  /** The node every consumer (speakers, OMT tap, meter) listens to: the limiter once it is in. */
  private get out(): AudioNode | null {
    return this.limiterNode ?? this.node
  }

  /** Gain target: boost above 1 only while the limiter is in the graph. */
  private get target(): number {
    return this.limiterNode ? this.gain : Math.min(1, this.gain)
  }

  private applyLocal(): void {
    const out = this.out
    if (this.ctx && out) {
      if (this.plan.local && !this.localOn) {
        out.connect(this.ctx.destination)
        this.localOn = true
      } else if (!this.plan.local && this.localOn) {
        try {
          out.disconnect(this.ctx.destination)
        } catch {
          // Already disconnected.
        }
        this.localOn = false
      }
    }
    // Elements outside the graph follow the plan through their volume.
    for (const [v, src] of this.sources) if (src === null) v.volume = this.elementVolume()
  }

  /** `HTMLMediaElement.volume` throws above 1, so a fallback element never takes the boost. */
  private elementVolume(): number {
    return this.plan.local ? Math.min(1, this.gain) : 0
  }

  private async loadLimiter(ctx: SinkContext): Promise<void> {
    try {
      if (!this.opts.limiterModuleUrl) throw new Error('no limiter module')
      await ctx.audioWorklet.addModule(this.opts.limiterModuleUrl)
      if (this.ctx !== ctx || !this.node) return // closed while loading
      const node =
        this.opts.makeLimiterNode?.(ctx) ??
        new AudioWorkletNode(ctx, 'limiter', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          channelCount: 2,
          channelCountMode: 'explicit'
        })
      node.port.onmessage = (e: MessageEvent): void => {
        const m = e.data as {
          prePeak: number
          minGain: number
          peak: number[]
          squares: number[]
          frames: number
        }
        this.post = {
          rms: Math.sqrt(Math.max(...m.squares) / m.frames),
          peak: Math.max(...m.peak)
        }
        this.prePeak = Math.max(this.prePeak, m.prePeak)
        this.reduction = m.minGain
      }
      // Move every consumer behind the limiter, then allow the boost. The old links go last, so
      // a failure half way leaves the sound where it was.
      const g = this.node
      const consumers: AudioNode[] = []
      if (this.localOn) consumers.push(ctx.destination)
      if (this.tapNode) consumers.push(this.tapNode)
      if (this.analyser) consumers.push(this.analyser)
      const moved: AudioNode[] = []
      try {
        for (const c of consumers) node.connect(c)
        g.connect(node)
        for (const c of consumers) {
          g.disconnect(c)
          moved.push(c)
        }
      } catch (e) {
        // Undo, so no consumer is fed twice (+6 dB) or left without a feed.
        for (const c of moved) g.connect(c)
        try {
          g.disconnect(node)
          node.disconnect()
        } catch {
          // Already disconnected.
        }
        throw e
      }
      this.limiterNode = node
      g.gain.setTargetAtTime(this.target, ctx.currentTime, GAIN_TIME_CONSTANT)
    } catch (e) {
      // A rejection that arrives after close()/reopen belongs to a context that is gone.
      if (this.ctx === ctx) this.limiterFailed = true
      console.warn('[audio] limiter could not be loaded, boost is off:', e)
    }
  }

  private async loadTap(): Promise<boolean> {
    try {
      if (!this.ctx) return false
      if (!this.opts.tapModuleUrl) throw new Error('no tap module')
      await this.ctx.audioWorklet.addModule(this.opts.tapModuleUrl)
      return true
    } catch (e) {
      this.tapFailed = true
      console.warn('[audio] OMT sound tap could not be loaded:', e)
      this.opts.onWarning?.('no-sound')
      return false
    }
  }

  private addTap(): void {
    const out = this.out
    if (!this.plan.tap || this.tapNode || !this.ctx || !out) return
    try {
      const node =
        this.opts.makeTapNode?.(this.ctx) ??
        new AudioWorkletNode(this.ctx, 'omt-tap', {
          numberOfInputs: 1,
          numberOfOutputs: 1,
          outputChannelCount: [2],
          channelCount: 2,
          channelCountMode: 'explicit'
        })
      node.port.onmessage = (e: MessageEvent): void => {
        const m = e.data as { data: Float32Array; samples: number }
        try {
          // Copied, not transferred: Electron's main process receives a
          // transferred buffer as null (verified in the packaged app).
          this.port?.postMessage(m)
        } catch {
          // The port is gone: this block is dropped, the next port gets the next ones.
        }
      }
      // A node nothing pulls on never runs: end it in a silent sink to the destination.
      const sink = this.ctx.createGain()
      sink.gain.value = 0
      out.connect(node)
      node.connect(sink)
      sink.connect(this.ctx.destination)
      this.tapNode = node
      this.tapSink = sink
      this.wake()
    } catch (e) {
      this.tapFailed = true
      console.warn('[audio] OMT sound tap could not be started:', e)
      this.opts.onWarning?.('no-sound')
    }
  }

  private removeTap(): void {
    const node = this.tapNode
    if (!node) return
    this.tapNode = null
    try {
      this.out?.disconnect(node)
      node.disconnect()
      this.tapSink?.disconnect()
    } catch {
      // Already disconnected.
    }
    node.port.onmessage = null
    // A processor whose process() keeps returning true stays alive: let it end.
    try {
      node.port.postMessage('stop')
    } catch {
      // Port already closed.
    }
    this.tapSink = null
    this.settle()
  }

  /**
   * Plays PowerPoint's sound (blocks main sends over `port`) through the shared gain, so the
   * deck level, master and route apply to it like any video. A new port replaces the old one;
   * null disconnects. False when Web Audio or the worklet is not usable: only the sound is
   * lost, the picture is unaffected.
   */
  async setPcmPort(port: MessagePort | null): Promise<boolean> {
    if (!port) {
      this.pcmPort = null
      this.removePcm()
      return true
    }
    this.pcmPort = port
    if (!this.fallback && !this.ctx) this.open()
    if (!this.ctx || !this.node) return false
    this.resume()
    if (!this.pcmNode) {
      this.pcmLoad ??= this.loadPcm()
      if (!(await this.pcmLoad)) return false
      // A newer port (or null) arrived while the module was loading.
      if (this.pcmPort !== port || !this.ctx || !this.node) return this.pcmPort !== null
      if (!this.pcmNode && !this.addPcm()) return false
    }
    this.pcmNode?.port.postMessage({ port }, [port])
    this.settle()
    return true
  }

  private async loadPcm(): Promise<boolean> {
    try {
      if (!this.ctx) return false
      if (!this.opts.pcmModuleUrl) throw new Error('no PCM module')
      await this.ctx.audioWorklet.addModule(this.opts.pcmModuleUrl)
      return true
    } catch (e) {
      this.pcmLoad = null
      console.warn('[audio] PowerPoint sound could not be loaded:', e)
      return false
    }
  }

  private addPcm(): boolean {
    if (!this.ctx || !this.node) return false
    try {
      const node =
        this.opts.makePcmNode?.(this.ctx) ??
        new AudioWorkletNode(this.ctx, 'pcm-source', {
          numberOfInputs: 0,
          numberOfOutputs: 1,
          outputChannelCount: [2]
        })
      node.port.onmessage = (e: MessageEvent): void => {
        if (e.data === 'pcm:on') {
          this.pcmActive = true
          this.wake()
        } else if (e.data === 'pcm:off') {
          this.pcmActive = false
          this.settle()
        }
      }
      node.connect(this.node)
      this.pcmNode = node
      return true
    } catch (e) {
      console.warn('[audio] PowerPoint sound could not be started:', e)
      return false
    }
  }

  private removePcm(): void {
    const node = this.pcmNode
    if (!node) return
    this.pcmNode = null
    this.pcmActive = false
    try {
      node.port.onmessage = null
      node.port.postMessage({ port: null })
      node.disconnect()
    } catch {
      // Already disconnected.
    }
    this.settle()
  }

  /** Routes a video's sound into the shared gain. Safe to call on every render. */
  attach(v: HTMLVideoElement): void {
    if (this.sources.has(v)) return
    if (!this.fallback && !this.ctx) this.open()
    if (this.ctx && this.node) {
      try {
        const src = this.elementNodes.get(v) ?? this.ctx.createMediaElementSource(v)
        this.elementNodes.set(v, src)
        src.connect(this.node)
        this.sources.set(v, src)
        // At attach, before the video plays: its first sound is not lost to a sleeping context.
        this.wake()
      } catch (e) {
        this.useFallback(e)
      }
    }
    if (!this.sources.has(v)) this.sources.set(v, null)
    if (this.sources.get(v) === null) v.volume = this.elementVolume()
    this.sinkElement(v)
  }

  /**
   * Routes a captured stream's sound (a web deck's page) into the same gain.
   * False when Web Audio is not usable: the stream then has no sound here (a
   * captured page is never played locally by Chromium either).
   */
  attachStream(stream: MediaStream): boolean {
    if (this.streams.has(stream)) return true
    if (!this.fallback && !this.ctx) this.open()
    if (!this.ctx || !this.node) return false
    try {
      const src = this.ctx.createMediaStreamSource(stream)
      src.connect(this.node)
      this.streams.set(stream, src)
      this.wake()
      return true
    } catch (e) {
      console.warn('[audio] web page sound could not be connected:', e)
      return false
    }
  }

  /** Disconnects a stream's sound (its layer is going away or muted). */
  detachStream(stream: MediaStream): void {
    try {
      this.streams.get(stream)?.disconnect()
    } catch {
      // Already disconnected.
    }
    this.streams.delete(stream)
    this.settle()
  }

  /** A detached element to use again, instead of creating (and so leaking) a new one. */
  reuse(): HTMLVideoElement | undefined {
    return this.spare.pop()
  }

  /** Disconnects a video that is about to be removed; the caller stops it right away. */
  detach(v: HTMLVideoElement): void {
    if (!this.sources.has(v)) return
    this.spare.push(v)
    try {
      this.sources.get(v)?.disconnect()
    } catch {
      // Already disconnected: nothing to release.
    }
    this.sources.delete(v)
    this.settle()
  }

  /**
   * The level the sound path was last given (0–4): the gain target (at most 1 until the limiter
   * is in), or for elements outside the graph the volume they actually carry. Lets the e2e
   * read what the audio path received, not what React computed.
   */
  get level(): number {
    if (!this.node) {
      for (const [v, src] of this.sources) if (src === null) return v.volume
    }
    return this.target
  }

  /**
   * Linear level (0–1 RMS) of the sound after the limiter, whether or not it is played here.
   * 0 when nothing is attached or Web Audio is not usable (a fallback element has no graph to
   * read). Never touches the pre-limiter peak.
   */
  signal(): number {
    return this.read().rms
  }

  /**
   * What the meters read. `rms` and `peak` are post-limiter, loudest channel.
   * `prePeak` is the largest pre-limiter peak posted since the last call that did not pass
   * `keepPre` (the reader that owns the CLIP light resets it, other readers peek).
   * `reduction` is the lowest limiter gain of the last report (1 = none).
   */
  levels(keepPre = false): OutputLevels {
    const { prePeak, reduction } = this
    if (!keepPre) this.prePeak = 0
    return { ...this.read(), prePeak, reduction }
  }

  /**
   * Post-limiter rms and peak. The limiter reports them per channel; the analyser downmixes to
   * mono (one-channel sound would read 6 dB low), so it is only used when there is no limiter.
   */
  private read(): { rms: number; peak: number } {
    // A suspended context posts nothing new: the last report would stay on the meter.
    if (this.sleeping) return { rms: 0, peak: 0 }
    if (this.limiterNode) return this.post
    if (!this.analyser || !this.block) return { rms: 0, peak: 0 }
    this.analyser.getFloatTimeDomainData(this.block)
    let peak = 0
    for (const s of this.block) peak = Math.max(peak, Math.abs(s))
    return { rms: rms(this.block), peak }
  }

  /** Sets the gain (0–4) of everything attached. */
  setGain(g: number): void {
    this.gain = Math.min(MAX_GAIN, Math.max(0, g))
    if (this.ctx && this.node) {
      this.node.gain.setTargetAtTime(this.target, this.ctx.currentTime, GAIN_TIME_CONSTANT)
    }
    // Elements outside the graph (fallback) take the volume themselves.
    for (const [v, src] of this.sources) if (src === null) v.volume = this.elementVolume()
  }

  /**
   * Sets the audio device ('' = default). The context is asked every time, so a
   * refusal never sticks; elements outside the graph use their own `setSinkId`.
   */
  async setSink(id: string): Promise<void> {
    this.sink = id
    this.sinkElements()
    // No context yet: it gets the device when it is created.
    if (this.ctx) await this.sinkContext(this.ctx, id)
  }

  /** True while the context sleeps because nothing can make a sound. */
  get idle(): boolean {
    return this.sleeping
  }

  /** Calls `cb(idle)` when the output falls asleep or wakes; returns the unsubscribe. */
  onIdle(cb: (idle: boolean) => void): () => void {
    this.idleListeners.add(cb)
    return () => this.idleListeners.delete(cb)
  }

  /** Releases the context. */
  close(): void {
    for (const v of [...this.sources.keys()]) this.detach(v)
    for (const st of [...this.streams.keys()]) this.detachStream(st)
    this.removeTap()
    this.pcmPort = null
    this.removePcm()
    // These elements are bound to the context that closes here.
    this.spare.length = 0
    this.elementNodes = new WeakMap()
    const ctx = this.ctx
    if (this.limiterNode) this.limiterNode.port.onmessage = null
    this.limiterNode = null
    this.prePeak = 0
    this.reduction = 1
    this.post = { rms: 0, peak: 0 }
    this.ctx = null
    this.node = null
    this.analyser = null
    this.localOn = false
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    ctx?.close().catch(() => undefined)
  }

  private open(): void {
    try {
      const ctx: SinkContext = this.create()
      const node = ctx.createGain()
      node.gain.value = this.target
      this.ctx = ctx
      this.node = node
      ;(globalThis as unknown as { __probeAudio: unknown }).__probeAudio = this
      this.localOn = false
      this.limiterFailed = false
      this.addAnalyser(ctx, node)
      this.applyLocal()
    } catch (e) {
      this.useFallback(e)
      return
    }
    if (this.sink !== '') void this.sinkContext(this.ctx, this.sink)
    if (this.opts.limiterModuleUrl || this.opts.makeLimiterNode) void this.loadLimiter(this.ctx)
  }

  /** The level meter's tap: a silent branch, so it never changes what is heard. */
  private addAnalyser(ctx: AudioContext, node: AudioNode): void {
    try {
      const a = ctx.createAnalyser()
      a.fftSize = 2048
      const mute = ctx.createGain()
      mute.gain.value = 0
      node.connect(a)
      // An analyser nothing pulls on may not run: end it in a silent sink like the OMT tap.
      a.connect(mute)
      mute.connect(ctx.destination)
      this.analyser = a
      this.block = new Float32Array(a.fftSize)
    } catch {
      // No analyser (a test double): the meter stays empty, the sound is unaffected.
      this.analyser = null
    }
  }

  /** Something can make a sound: keep the context running (wake it when it sleeps). */
  private wake(): void {
    if (this.idleTimer) clearTimeout(this.idleTimer)
    this.idleTimer = null
    if (this.sleeping) {
      this.sleeping = false
      for (const cb of this.idleListeners) cb(false)
      // The suspend may still be pending (state 'running'): resume() runs after it either way.
      this.ctx
        ?.resume()
        .catch((e: unknown) => console.warn('[audio] could not start the sound:', e))
      return
    }
    this.resume()
  }

  /** A source went away: once nothing can make a sound for IDLE_SUSPEND_MS, suspend. */
  private settle(): void {
    if (this.busy() || this.idleTimer || this.sleeping || !this.ctx) return
    this.idleTimer = setTimeout(() => {
      this.idleTimer = null
      const ctx = this.ctx
      if (this.busy() || !ctx || this.sleeping) return
      this.sleeping = true
      ctx.suspend().catch(() => undefined)
      for (const cb of this.idleListeners) cb(true)
    }, IDLE_SUSPEND_MS)
  }

  private busy(): boolean {
    if (this.tapNode || this.pcmActive || this.streams.size > 0) return true
    for (const src of this.sources.values()) if (src) return true
    return false
  }

  /** Autoplay can leave a new context suspended, and then nothing is heard. */
  private resume(): void {
    if (this.ctx?.state !== 'suspended') return
    this.ctx.resume().catch((e: unknown) => console.warn('[audio] could not start the sound:', e))
  }

  private async sinkContext(ctx: SinkContext, id: string): Promise<void> {
    try {
      if (!ctx.setSinkId) throw new Error('AudioContext.setSinkId is not available')
      await ctx.setSinkId(id)
    } catch (e) {
      // Elements in the graph play through the context, so their own setSinkId
      // would do nothing; the next setSink tries the context again.
      console.warn('[audio] audio device could not be used, playing on the default device:', e)
    }
  }

  private useFallback(why: unknown): void {
    if (this.fallback) return
    this.fallback = true
    // Elements already connected stay in the graph (disconnecting would silence
    // them for good); only the ones that cannot be connected use their volume.
    if (this.sources.size === 0 && this.spare.length === 0) {
      this.node = null
      this.limiterNode = null
      this.analyser = null
      this.ctx?.close().catch(() => undefined)
      this.ctx = null
    }
    console.warn('[audio] Web Audio is not available, using the video volume:', why)
  }

  private sinkElements(): void {
    for (const v of this.sources.keys()) this.sinkElement(v)
  }

  /** Routes an element outside the graph to the device through its own `setSinkId`. */
  private sinkElement(v: HTMLVideoElement): void {
    if (this.sources.get(v) !== null) return
    if ((this.routed.get(v) ?? '') === this.sink) return
    this.routed.set(v, this.sink)
    ;(v as SinkElement)
      .setSinkId?.(this.sink)
      .catch((e: unknown) =>
        console.warn('[video] audio device could not be used, playing on the default device:', e)
      )
  }
}
