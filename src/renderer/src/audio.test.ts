import { describe, expect, it } from 'vitest'
import {
  audioOutputs,
  defaultDeviceLabel,
  monitorSinkId,
  outputGateOpen,
  pickSink,
  sinkIsDefault,
  pageBoostBlocked
} from './audio'

const devices = [{ deviceId: 'default' }, { deviceId: 'hdmi-1' }]

describe('pickSink', () => {
  it('no saved device uses the default sink', () => {
    expect(pickSink(null, devices)).toEqual({ sinkId: '', missing: false })
  })

  it('a saved device that is present is used', () => {
    expect(pickSink('hdmi-1', devices)).toEqual({ sinkId: 'hdmi-1', missing: false })
  })

  it('a saved device that is gone falls back to the default and is reported missing', () => {
    expect(pickSink('usb-9', devices)).toEqual({ sinkId: '', missing: true })
    expect(pickSink('usb-9', [])).toEqual({ sinkId: '', missing: true })
  })
})

describe('outputGateOpen', () => {
  const def = { deviceId: null, muted: false }
  const saved = { deviceId: 'hdmi-1', muted: true }

  it('waits for the audio settings, until the timeout', () => {
    expect(outputGateOpen(null, null, false)).toBe(false)
    expect(outputGateOpen(null, [], false)).toBe(false)
    expect(outputGateOpen(null, null, true)).toBe(true)
  })

  it('the default device needs no device list', () => {
    expect(outputGateOpen(def, null, false)).toBe(true)
  })

  it('a saved device waits for the device list, until the timeout', () => {
    expect(outputGateOpen(saved, null, false)).toBe(false)
    expect(outputGateOpen(saved, null, true)).toBe(true)
    expect(outputGateOpen(saved, [], false)).toBe(true)
  })
})

describe('monitorSinkId', () => {
  const devs = [{ deviceId: 'hdmi' }, { deviceId: 'phones' }]
  const own = (monitorDeviceId: string | null): Parameters<typeof monitorSinkId>[0] => ({
    deviceId: 'hdmi',
    monitorDeviceId
  })

  it('auto plays on the output device', () => {
    expect(monitorSinkId(own('phones'), true, devs)).toBe('hdmi')
  })

  it('Monitor plays on its own device', () => {
    expect(monitorSinkId(own('phones'), false, devs)).toBe('phones')
  })

  it('Monitor with no device of its own follows the output device', () => {
    expect(monitorSinkId(own(null), false, devs)).toBe('hdmi')
  })

  it('an unplugged Monitor device falls back to the output device', () => {
    expect(monitorSinkId(own('gone'), false, devs)).toBe('hdmi')
  })
})

describe('Linux audio devices', () => {
  it('names the default device after the OS', () => {
    expect(defaultDeviceLabel('Win32')).toBe('Default (Windows)')
    expect(defaultDeviceLabel('Linux x86_64')).toBe('Default (system)')
  })

  it('hides the private LibreOffice sink', () => {
    const all = [
      { kind: 'audiooutput', deviceId: 'a', label: 'Built-in Audio' },
      { kind: 'audiooutput', deviceId: 'b', label: 'pptshare_lo' }
    ] as MediaDeviceInfo[]
    expect(audioOutputs(all).map((d) => d.deviceId)).toEqual(['a'])
  })
})

describe('the default output device', () => {
  const all = [
    { kind: 'audiooutput', deviceId: 'default', label: 'Default - Speakers (Realtek)' },
    { kind: 'audiooutput', deviceId: 'a', label: 'Speakers (Realtek)' },
    { kind: 'audiooutput', deviceId: 'b', label: 'HDMI TV (NVIDIA)' }
  ] as MediaDeviceInfo[]

  it('is marked from the virtual default entry', () => {
    expect(audioOutputs(all).map((d) => !!d.isDefault)).toEqual([true, false])
  })

  it('PowerPoint doubles only there: the default sink and the default device', () => {
    const devices = audioOutputs(all)
    expect(sinkIsDefault('', devices)).toBe(true)
    expect(sinkIsDefault('a', devices)).toBe(true)
    expect(sinkIsDefault('b', devices)).toBe(false)
  })
})

describe('pageBoostBlocked', () => {
  const devices = [{ deviceId: 'a', isDefault: true }, { deviceId: 'b' }]
  const local = { route: 'local' as const, deviceId: null }

  it('is true only while a page that plays itself has no copy that could carry the boost', () => {
    expect(pageBoostBlocked(true, local, devices)).toBe(true)
    expect(pageBoostBlocked(true, { ...local, deviceId: 'b' }, devices)).toBe(false)
    expect(pageBoostBlocked(true, { ...local, route: 'both' }, devices)).toBe(false)
    expect(pageBoostBlocked(false, local, devices)).toBe(false)
    expect(pageBoostBlocked(true, null, devices)).toBe(false)
  })
})
