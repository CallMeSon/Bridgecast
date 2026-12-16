import { describe, expect, it } from 'vitest'
import { decideCustomCommit } from './canvas-picker'

describe('decideCustomCommit', () => {
  const hd = { width: 1920, height: 1080 }

  it('does nothing when width or height is empty (keeps the missing-field hint)', () => {
    expect(
      decideCustomCommit({ width: '', height: '', value: null, inFlight: null, trigger: 'choose' })
    ).toEqual({ kind: 'noop' })
    expect(
      decideCustomCommit({
        width: '2000',
        height: '',
        value: null,
        inFlight: null,
        trigger: 'blur'
      })
    ).toEqual({ kind: 'noop' })
    expect(
      decideCustomCommit({
        width: '',
        height: '1000',
        value: hd,
        inFlight: null,
        trigger: 'enter'
      })
    ).toEqual({ kind: 'noop' })
  })

  it('rejects out-of-range sizes as invalid', () => {
    expect(
      decideCustomCommit({ width: '10', height: '10', value: hd, inFlight: null, trigger: 'enter' })
    ).toEqual({ kind: 'invalid' })
    expect(
      decideCustomCommit({
        width: '7680',
        height: '4320',
        value: hd,
        inFlight: null,
        trigger: 'choose'
      })
    ).toEqual({ kind: 'invalid' })
  })

  it('applies a valid size on enter, choose and blur, rounding odd sides down', () => {
    expect(
      decideCustomCommit({
        width: '2000',
        height: '1000',
        value: hd,
        inFlight: null,
        trigger: 'choose'
      })
    ).toEqual({ kind: 'apply', canvas: { width: 2000, height: 1000 }, rounded: false })
    expect(
      decideCustomCommit({
        width: '2001',
        height: '1001',
        value: hd,
        inFlight: null,
        trigger: 'enter'
      })
    ).toEqual({ kind: 'apply', canvas: { width: 2000, height: 1000 }, rounded: true })
    expect(
      decideCustomCommit({
        width: '1920',
        height: '1080',
        value: null,
        inFlight: null,
        trigger: 'choose'
      })
    ).toEqual({ kind: 'apply', canvas: hd, rounded: false })
  })

  it('rounds without saving when the rounded size already matches value', () => {
    expect(
      decideCustomCommit({
        width: '1921',
        height: '1081',
        value: hd,
        inFlight: null,
        trigger: 'enter'
      })
    ).toEqual({ kind: 'round-only', canvas: hd })
    expect(
      decideCustomCommit({
        width: '1920',
        height: '1080',
        value: hd,
        inFlight: null,
        trigger: 'enter'
      })
    ).toEqual({ kind: 'noop' })
  })

  it('retries on Enter or choosing Custom after a failed save, while blur skips a duplicate in-flight save', () => {
    const target = { width: 2000, height: 1000 }
    // A previous save was sent (inFlight === target) but failed so value is still hd.
    expect(
      decideCustomCommit({
        width: '2000',
        height: '1000',
        value: hd,
        inFlight: target,
        trigger: 'enter'
      })
    ).toEqual({ kind: 'apply', canvas: target, rounded: false })
    expect(
      decideCustomCommit({
        width: '2000',
        height: '1000',
        value: hd,
        inFlight: target,
        trigger: 'choose'
      })
    ).toEqual({ kind: 'apply', canvas: target, rounded: false })
    expect(
      decideCustomCommit({
        width: '2000',
        height: '1000',
        value: hd,
        inFlight: target,
        trigger: 'blur'
      })
    ).toEqual({ kind: 'noop' })
  })
})
