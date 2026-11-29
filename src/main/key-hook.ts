import { spawn as nodeSpawn } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { StringDecoder } from 'node:string_decoder'
import { BridgeClient } from './slideshow/bridge-protocol'
import type { BridgeChild } from './slideshow/powerpoint-engine'

/** The keyboard hook that makes the clicker keys exclusively ours (Windows key-bridge, or a fake). */
export interface KeyHook {
  /** Rejects when the helper cannot start. */
  start(): Promise<void>
  /** The virtual keys to take now; [] = every key passes. */
  set(vks: number[]): Promise<void>
  ping(): Promise<void>
  stop(): void
  on(ev: 'key', cb: (vk: number) => void): void
  /** The helper went away without being asked to. */
  on(ev: 'exit', cb: () => void): void
}

export function keyBridgeExePath(o: {
  packaged: boolean
  resourcesPath: string
  appPath: string
}): string {
  return o.packaged
    ? path.join(o.resourcesPath, 'key-bridge', 'key-bridge.exe')
    : path.join(o.appPath, 'native', 'key-bridge', 'bin', 'Release', 'net48', 'key-bridge.exe')
}

type SpawnFn = (exe: string, args: string[]) => BridgeChild

const defaultSpawn: SpawnFn = (exe, args) => {
  const child = nodeSpawn(exe, args, { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true })
  // A write to a helper that just died must not crash the app; `exit` reports it.
  child.stdin.on('error', () => {})
  return child as unknown as BridgeChild
}

const REPLY_MS = 3000

/** key-bridge.exe over JSON lines (see `native/key-bridge/README.md`). One use: start, then stop. */
export class HelperKeyHook implements KeyHook {
  private child: BridgeChild | null = null
  private client: BridgeClient | null = null
  private keyCb: (vk: number) => void = () => {}
  private exitCb: () => void = () => {}
  private gone = false

  constructor(
    private o: {
      exe: string
      parentPid: number
      spawn?: SpawnFn
      exists?: (file: string) => boolean
    }
  ) {}

  on(ev: 'key', cb: (vk: number) => void): void
  on(ev: 'exit', cb: () => void): void
  on(ev: 'key' | 'exit', cb: (vk: number) => void): void {
    if (ev === 'key') this.keyCb = cb
    else this.exitCb = cb as () => void
  }

  async start(): Promise<void> {
    const exists = this.o.exists ?? fs.existsSync
    if (!exists(this.o.exe)) throw new Error(`key-bridge.exe not found at ${this.o.exe}`)
    const child = (this.o.spawn ?? defaultSpawn)(this.o.exe, ['--parent', String(this.o.parentPid)])
    const client = new BridgeClient((line) => void child.stdin.write(line))
    this.child = child
    this.client = client
    const out = new StringDecoder('utf8')
    child.stdout.on('data', (c) => client.feed(typeof c === 'string' ? c : out.write(c)))
    client.onEvent((e) => {
      if (e.event === 'key' && Number.isInteger(e.vk)) this.keyCb(e.vk as number)
    })
    const lost = (): void => {
      if (this.gone) return
      this.gone = true
      client.failAll('exited', 'The key helper stopped.')
      this.exitCb()
    }
    child.on('error', lost)
    child.on('exit', lost)
    await this.ping()
  }

  async set(vks: number[]): Promise<void> {
    await this.request('set', { keys: vks })
  }

  async ping(): Promise<void> {
    await this.request('ping', {})
  }

  private async request(cmd: 'set' | 'ping', args: Record<string, unknown>): Promise<void> {
    if (!this.client || this.gone) throw new Error('The key helper is not running.')
    await this.client.request(cmd, args, REPLY_MS)
  }

  stop(): void {
    if (this.gone) return
    this.gone = true
    this.client?.failAll('exited', 'The key helper stopped.')
    try {
      this.child?.stdin.end()
      // The OS removes the hook with the process, also when the helper is stuck.
      this.child?.kill()
    } catch {
      // already gone
    }
  }
}

/** Test stand-in (PPT_KEY_HOOK_FAKE): `press` plays a key the way the helper reports it. */
export class FakeKeyHook implements KeyHook {
  taken: number[] = []
  private keyCb: (vk: number) => void = () => {}

  constructor(private o: { missing?: boolean } = {}) {}

  start(): Promise<void> {
    return this.o.missing ? Promise.reject(new Error('fake helper missing')) : Promise.resolve()
  }
  set(vks: number[]): Promise<void> {
    this.taken = [...vks]
    return Promise.resolve()
  }
  ping(): Promise<void> {
    return Promise.resolve()
  }
  stop(): void {
    this.taken = []
  }
  on(ev: 'key', cb: (vk: number) => void): void
  on(ev: 'exit', cb: () => void): void
  on(ev: 'key' | 'exit', cb: (vk: number) => void): void {
    if (ev === 'key') this.keyCb = cb
  }
  /** False when the key is not taken (it would reach the other app). */
  press(vk: number): boolean {
    if (!this.taken.includes(vk)) return false
    this.keyCb(vk)
    return true
  }
}

const RESTART_MS = 1000
const PING_EVERY_MS = 1000
const MAX_RESTARTS = 3

/**
 * Keeps one key helper alive while wanted: pings it, restarts it after an exit or a hang, and
 * gives up after three restarts (until `run(false)`, then `run(true)`). `onChange` fires only when
 * `ready` or `failed` changes, never from inside `run` or `take`.
 */
export class KeyHookSupervisor {
  ready = false
  failed = false
  private wanted = false
  private hook: KeyHook | null = null
  private vks: number[] = []
  private restarts = 0
  private retry: ReturnType<typeof setTimeout> | undefined
  private heartbeat: ReturnType<typeof setInterval> | undefined

  constructor(
    private d: {
      create(): KeyHook
      onKey(vk: number): void
      onChange(): void
      warn(message: string): void
    }
  ) {}

  run(on: boolean): void {
    if (on === this.wanted) return
    this.wanted = on
    if (on) {
      this.restarts = 0
      void this.launch()
      return
    }
    clearTimeout(this.retry)
    this.drop()
    this.ready = false
    this.failed = false
  }

  /** Remembered, and sent again to a restarted helper. */
  take(vks: number[]): void {
    if (vks.join() === this.vks.join()) return
    this.vks = [...vks]
    const hook = this.hook
    if (hook && this.ready) hook.set(this.vks).catch((e: unknown) => this.lost(hook, e))
  }

  private async launch(): Promise<void> {
    let hook: KeyHook | null = null
    try {
      hook = this.d.create()
      this.hook = hook
      const mine = hook
      hook.on('key', (vk) => {
        if (this.hook === mine) this.d.onKey(vk)
      })
      hook.on('exit', () => this.lost(mine, 'exited'))
      await hook.start()
      if (this.hook !== hook) return
      await hook.set(this.vks)
      if (this.hook !== hook) return
    } catch (err) {
      if (hook) this.lost(hook, err)
      return
    }
    this.ready = true
    this.watch(hook)
    this.d.onChange()
  }

  private watch(hook: KeyHook): void {
    let waiting = false
    this.heartbeat = setInterval(() => {
      if (waiting) return
      waiting = true
      hook.ping().then(
        () => void (waiting = false),
        (e: unknown) => this.lost(hook, e)
      )
    }, PING_EVERY_MS)
  }

  private drop(): void {
    clearInterval(this.heartbeat)
    const hook = this.hook
    this.hook = null
    hook?.stop()
  }

  private lost(hook: KeyHook, reason: unknown): void {
    if (this.hook !== hook) return
    this.d.warn(`[clicker] key helper lost: ${String(reason)}`)
    this.drop()
    const wasReady = this.ready
    this.ready = false
    if (this.restarts < MAX_RESTARTS) {
      this.restarts++
      this.retry = setTimeout(() => void this.launch(), RESTART_MS)
    } else {
      this.failed = true
    }
    if (wasReady || this.failed) this.d.onChange()
  }
}
