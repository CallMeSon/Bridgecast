import { describe, expect, it } from 'vitest'
import { GlobalClicker, type ClickerDeps } from './clicker'
import type { Action } from '../shared/program'
import { DEFAULT_CLICKER_KEYS, type ClickerKeyId, type ClickerStatus } from '../shared/clicker'

// eslint-disable-next-line @typescript-eslint/explicit-function-return-type
function rig(taken: string[] = []) {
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
    onChange: (s) => void changes.push(s),
    warn: (m) => void warns.push(m)
  }
  return { c: new GlobalClicker(d), reg, dispatched, warns, st, changes }
}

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

  it('dispose releases every key', () => {
    const { c, reg } = rig()
    c.sync()
    c.dispose()
    expect(reg.size).toBe(0)
  })
})
