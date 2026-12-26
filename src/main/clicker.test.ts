import { describe, expect, it } from 'vitest'
import { GlobalClicker, systemShortcuts, type ClickerDeps } from './clicker'
import type { Action } from '../shared/program'
import { DEFAULT_CLICKER_KEYS, type ClickerKeyId, type ClickerStatus } from '../shared/clicker'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function hookRig() {
  const hook = {
    ready: true,
    failed: false,
    running: false,
    taken: [] as number[],
    run(on: boolean) {
      this.running = on
    },
    take(vks: number[]) {
      this.taken = vks
    }
  }
  return { ...rig([], hook), hook }
}

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function rig(taken: string[] = [], hook?: ClickerDeps['hook']) {
  const reg = new Map<string, () => void>()
  const dispatched: Action[] = []
  const warns: string[] = []
  const st = {
    enabled: true,
    open: true,
    focused: false,
    onAir: true,
    keys: [...DEFAULT_CLICKER_KEYS] as ClickerKeyId[]
  }
  const changes: ClickerStatus[] = []
  const d: ClickerDeps = {
    register: (a, cb) => {
      if (taken.includes(a)) return false
      reg.set(a, cb)
      return true
    },
    unregister: (a) => void reg.delete(a),
    dispatch: (a) => void dispatched.push(a),
    enabled: () => st.enabled,
    operatorOpen: () => st.open,
    bridgecastFocused: () => st.focused,
    wayland: false,
    onAir: () => st.onAir,
    keys: () => st.keys,
    hook,
    onChange: (s) => void changes.push(s),
    warn: (m) => void warns.push(m)
  }
  return { c: new GlobalClicker(d), reg, dispatched, warns, st, changes }
}

describe('systemShortcuts', () => {
  const calls: string[] = []
  const real = {
    register: (a: string) => !!calls.push(a),
    unregister: (a: string) => void calls.push(a)
  }
  it('a test run claims no real key', () => {
    const fake = systemShortcuts(true, real)
    expect(fake.register('PageDown', () => undefined)).toBe(true)
    fake.unregister('PageDown')
    expect(calls).toEqual([])
  })
  it('a normal run uses the system', () => expect(systemShortcuts(false, real)).toBe(real))
})

describe('GlobalClicker', () => {
  it('registers its keys when in the background and releases them on focus', () => {
    const { c, reg, st } = rig()
    c.sync()
    expect([...reg.keys()].sort()).toEqual(['Down', 'Left', 'PageDown', 'PageUp', 'Right', 'Up'])
    expect(c.status().active).toBe(true)
    st.focused = true
    c.sync()
    expect(reg.size).toBe(0)
    expect(c.status().active).toBe(false)
  })

  it('does not register when the setting is off, and releases when turned off', () => {
    const { c, reg, st } = rig()
    st.enabled = false
    c.sync()
    expect(reg.size).toBe(0)
    st.enabled = true
    c.sync()
    st.enabled = false
    c.sync()
    expect(reg.size).toBe(0)
  })

  it('a pressed key dispatches the in-window action', () => {
    const { c, reg, dispatched } = rig()
    c.sync()
    reg.get('PageDown')!()
    reg.get('Left')!()
    expect(dispatched).toEqual([{ type: 'next' }, { type: 'prev' }])
  })

  it('a shortcut pressed after Off air or focus, before the next sync, dispatches nothing', () => {
    const { c, reg, st, dispatched } = rig()
    c.sync()
    st.onAir = false
    reg.get('PageDown')!()
    st.onAir = true
    st.focused = true
    reg.get('PageDown')!()
    expect(dispatched).toEqual([])
  })

  it('names the keys another app kept and keeps the others', () => {
    const { c, reg, warns } = rig(['PageUp', 'Right'])
    c.sync()
    expect(c.status().failed).toEqual(['Right', 'PageUp'])
    expect([...reg.keys()].sort()).toEqual(['Down', 'Left', 'PageDown', 'Up'])
    expect(warns).toHaveLength(1)
  })

  it('a throwing register counts as failed and never throws', () => {
    const r = rig()
    const c = new GlobalClicker({
      ...{
        register: () => {
          throw new Error('wayland')
        },
        unregister: () => {},
        dispatch: () => {},
        enabled: () => true,
        operatorOpen: () => true,
        bridgecastFocused: () => false,
        wayland: true,
        onAir: () => true,
        keys: () => [...DEFAULT_CLICKER_KEYS],
        onChange: () => {},
        warn: () => {}
      }
    })
    expect(() => c.sync()).not.toThrow()
    expect(c.status().failed).toHaveLength(6)
    expect(r.reg.size).toBe(0)
  })

  it('claims exactly the configured keys and follows a change while claimed', () => {
    const { c, reg, st } = rig()
    c.sync()
    expect([...reg.keys()].sort()).toEqual(['Down', 'Left', 'PageDown', 'PageUp', 'Right', 'Up'])
    st.keys = ['pagedown', 'b']
    c.sync()
    expect([...reg.keys()].sort()).toEqual(['B', 'PageDown'])
  })

  it('B toggles Black; no keys means nothing is claimed', () => {
    const { c, dispatched, reg, st } = rig()
    st.keys = ['b']
    c.sync()
    c.press('B')
    expect(dispatched).toEqual([{ type: 'toggleBlack' }])
    st.keys = []
    c.sync()
    expect(reg.size).toBe(0)
    expect(c.status().active).toBe(false)
  })

  it('claims nothing off air and tells the renderer when the air state changes', () => {
    const { c, reg, st, changes } = rig()
    st.onAir = false
    st.focused = true
    c.sync()
    expect(reg.size).toBe(0)
    st.onAir = true
    c.sync()
    expect(changes.at(-1)?.onAir).toBe(true)
    st.focused = false
    c.sync()
    expect(reg.size).toBe(6)
    st.onAir = false
    c.sync()
    expect(reg.size).toBe(0)
    expect(changes.at(-1)).toMatchObject({ onAir: false, active: false, mode: 'shortcut' })
  })

  it('with a ready hook, takes the VKs instead of registering shortcuts', () => {
    const { c, reg, hook } = hookRig()
    c.sync()
    expect(reg.size).toBe(0)
    expect(hook.taken).toEqual([34, 39, 40, 33, 37, 38])
    expect(c.status()).toMatchObject({ mode: 'exclusive', active: true, failed: [] })
  })

  it('a hook key dispatches its action; unpicked keys do nothing', () => {
    const { c, dispatched } = hookRig()
    c.sync()
    c.hookKey(34)
    c.hookKey(33)
    c.hookKey(0x42)
    expect(dispatched).toEqual([{ type: 'next' }, { type: 'prev' }])
  })

  it('focus or off air empties the hook list and a late key event dispatches nothing', () => {
    const { c, hook, st, dispatched } = hookRig()
    c.sync()
    st.focused = true
    c.sync()
    expect(hook.taken).toEqual([])
    c.hookKey(34)
    st.focused = false
    st.onAir = false
    c.sync()
    expect(hook.taken).toEqual([])
    c.hookKey(34)
    expect(dispatched).toEqual([])
  })

  it('falls back to shortcuts while the hook is not ready, and releases them when it returns', () => {
    const { c, reg, hook } = hookRig()
    hook.ready = false
    c.sync()
    expect(reg.size).toBe(6)
    expect(hook.taken).toHaveLength(6)
    expect(c.status()).toMatchObject({ mode: 'shortcut', problem: null })
    hook.ready = true
    c.sync()
    expect(reg.size).toBe(0)
  })

  it('a failed hook reports the problem text and mode shortcut', () => {
    const { c, hook } = hookRig()
    hook.ready = false
    hook.failed = true
    c.sync()
    expect(c.status()).toMatchObject({
      mode: 'shortcut',
      problem: 'The key helper could not start. Some apps may still get these keys.'
    })
  })

  it('runs the helper only while enabled with the operator window open, on air or not', () => {
    const { c, hook, st } = hookRig()
    st.onAir = false
    c.sync()
    expect(hook.running).toBe(true)
    st.enabled = false
    c.sync()
    expect(hook.running).toBe(false)
    st.enabled = true
    st.open = false
    c.sync()
    expect(hook.running).toBe(false)
    st.open = true
    c.sync()
    c.dispose()
    expect(hook.running).toBe(false)
  })

  it('dispose releases every key', () => {
    const { c, reg } = rig()
    c.sync()
    c.dispose()
    expect(reg.size).toBe(0)
  })
})
