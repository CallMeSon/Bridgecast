import { describe, expect, it } from 'vitest'
import { monitorSinkId, outputGateOpen, pickSink } from './audio'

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
