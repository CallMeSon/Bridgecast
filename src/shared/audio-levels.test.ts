import { describe, expect, it } from 'vitest'
import {
  DECK_VOLUME_MAX,
  DEFAULT_DECK_AUDIO,
  MASTER_VOLUME_MAX,
  boostBlocked,
  boostOnly,
  deckVolumeMax,
  effectiveGain,
  pptLevelControl,
  pptOwnsSound,
  pptSoundsItself,
  pptSessionSound,
  pptSoundLocked,
  sanitizeDeckAudio,
  sanitizeVolume
} from './audio-levels'

describe('boostBlocked', () => {
  it('blocks only the routes that bypass Web Audio', () => {
    expect(boostBlocked('fallback')).toBe(true)
    expect(boostBlocked('device')).toBe(true)
    expect(boostBlocked('pipe')).toBe(false)
    expect(boostBlocked('monitor')).toBe(false)
    expect(boostBlocked('none')).toBe(false)
  })
})

describe('boostOnly', () => {
  it('adds only the part above 100% to a copy that already carries the level', () => {
    expect([0, 0.1, 1, 4].map(boostOnly)).toEqual([0, 1, 1, 4])
  })
})

describe('sanitizeVolume', () => {
  it('rounds to an integer', () => {
    expect(sanitizeVolume(55.6)).toBe(56)
    expect(sanitizeVolume(40)).toBe(40)
  })

  it('clamps to 0–100', () => {
    expect(sanitizeVolume(-3)).toBe(0)
    expect(sanitizeVolume(140)).toBe(100)
  })

  it('falls back for anything that is not a finite number', () => {
    for (const raw of ['x', NaN, Infinity, undefined, null, {}]) {
      expect(sanitizeVolume(raw)).toBe(100)
    }
    expect(sanitizeVolume(undefined, 70)).toBe(70)
  })

  it('clamps to the given max', () => {
    expect(sanitizeVolume(150, 100, 200)).toBe(150)
    expect(sanitizeVolume(250, 100, 200)).toBe(200)
    expect(sanitizeVolume(150)).toBe(100)
  })
})

describe('sanitizeDeckAudio', () => {
  it('a deck may be boosted to 400', () => {
    expect(sanitizeDeckAudio({ volume: 150, muted: false }).volume).toBe(150)
    expect(sanitizeDeckAudio({ volume: 999, muted: false }).volume).toBe(400)
  })

  it('keeps valid values', () => {
    expect(sanitizeDeckAudio({ volume: 40, muted: true })).toEqual({ volume: 40, muted: true })
  })

  it('defaults a missing or non-object value to full volume, not muted', () => {
    expect(sanitizeDeckAudio({})).toEqual({ volume: 100, muted: false })
    expect(sanitizeDeckAudio(null)).toEqual({ volume: 100, muted: false })
    expect(sanitizeDeckAudio([])).toEqual({ volume: 100, muted: false })
    expect(DEFAULT_DECK_AUDIO).toEqual({ volume: 100, muted: false })
  })

  it('a muted flag that is not a boolean means not muted', () => {
    expect(sanitizeDeckAudio({ volume: 40, muted: 'yes' })).toEqual({ volume: 40, muted: false })
  })
})

describe('effectiveGain', () => {
  const master = { masterVolume: 100, muted: false }

  it('is 1 at full deck and master volume', () => {
    expect(effectiveGain({ volume: 100, muted: false }, master)).toBe(1)
  })

  it('a boosted deck gives a gain above 1', () => {
    expect(effectiveGain({ volume: 150, muted: false }, { masterVolume: 100, muted: false })).toBe(
      1.5
    )
  })

  it('multiplies deck and master', () => {
    expect(effectiveGain({ volume: 50, muted: false }, { masterVolume: 50, muted: false })).toBe(
      0.25
    )
  })

  it('is 0 when the deck or the master is muted, or the deck volume is 0', () => {
    expect(effectiveGain({ volume: 100, muted: true }, master)).toBe(0)
    expect(effectiveGain({ volume: 100, muted: false }, { masterVolume: 100, muted: true })).toBe(0)
    expect(effectiveGain({ volume: 0, muted: false }, master)).toBe(0)
  })
})

describe('boost range 0-400', () => {
  it('sanitizeVolume takes a max, default 100', () => {
    expect(sanitizeVolume(250, 100, 400)).toBe(250)
    expect(sanitizeVolume(9999, 100, 400)).toBe(400)
    expect(sanitizeVolume(-5, 100, 400)).toBe(0)
    expect(sanitizeVolume(250)).toBe(100)
    expect(sanitizeVolume('x', 100, 400)).toBe(100)
    expect(sanitizeVolume(NaN, 7, 400)).toBe(7)
  })
  it('sanitizeDeckAudio allows up to DECK_VOLUME_MAX', () => {
    expect(DECK_VOLUME_MAX).toBe(400)
    expect(MASTER_VOLUME_MAX).toBe(100)
    expect(sanitizeDeckAudio({ volume: 400, muted: false }).volume).toBe(400)
    expect(sanitizeDeckAudio({ volume: 5000 }).volume).toBe(400)
    expect(sanitizeDeckAudio(undefined)).toEqual({ volume: 100, muted: false })
  })
  it('effectiveGain reaches 4', () => {
    const m = { masterVolume: 100, muted: false }
    expect(effectiveGain({ volume: 400, muted: false }, m)).toBe(4)
    expect(effectiveGain({ volume: 250, muted: false }, { ...m, masterVolume: 80 })).toBe(2)
    expect(effectiveGain({ volume: 250, muted: true }, m)).toBe(0)
    expect(effectiveGain({ volume: 250, muted: false }, { ...m, muted: true })).toBe(0)
  })
})

describe('pptOwnsSound', () => {
  it('is a native deck anywhere PowerPoint plays it, not LibreOffice on Linux', () => {
    expect(pptOwnsSound('native', 'Win32')).toBe(true)
    expect(pptOwnsSound('native', 'MacIntel')).toBe(true)
    expect(pptOwnsSound('native', 'Linux x86_64')).toBe(false)
    expect(pptOwnsSound('vector', 'Win32')).toBe(false)
    expect(pptOwnsSound(undefined, 'Win32')).toBe(false)
  })
})

describe('pptLevelControl, pptSoundLocked and deckVolumeMax', () => {
  it('enables session level control on Windows only', () => {
    expect(pptLevelControl('Win32')).toBe(true)
    expect(pptLevelControl('win32')).toBe(true)
    expect(pptLevelControl('MacIntel')).toBe(false)
    expect(pptLevelControl('darwin')).toBe(false)
    expect(pptLevelControl('Linux x86_64')).toBe(false)
  })

  it('locks sound controls only for native PowerPoint off Windows (macOS)', () => {
    expect(pptSoundLocked('native', 'Win32')).toBe(false)
    expect(pptSoundLocked('native', 'MacIntel')).toBe(true)
    expect(pptSoundLocked('native', 'Linux x86_64')).toBe(false)
    expect(pptSoundLocked('vector', 'MacIntel')).toBe(false)
    expect(pptSoundLocked('images', 'MacIntel')).toBe(false)
  })

  it('caps deck volume controls at 100 for PowerPoint decks and keeps 400 for everything else', () => {
    expect(deckVolumeMax('native', 'Win32')).toBe(100)
    expect(deckVolumeMax('native', 'MacIntel')).toBe(100)
    expect(deckVolumeMax('native', 'Linux x86_64')).toBe(400)
    expect(deckVolumeMax('vector', 'Win32')).toBe(400)
    expect(deckVolumeMax('images', 'Win32')).toBe(400)
    expect(deckVolumeMax(undefined, 'Win32')).toBe(400)
  })
})

describe('pptSessionSound', () => {
  const master = { masterVolume: 100, muted: false }

  it('multiplies deck and master level and caps at 100%', () => {
    expect(pptSessionSound({ volume: 100, muted: false }, master, false)).toEqual({
      volume: 1,
      muted: false
    })
    expect(pptSessionSound({ volume: 30, muted: false }, master, false)).toEqual({
      volume: 0.3,
      muted: false
    })
    expect(
      pptSessionSound({ volume: 50, muted: false }, { masterVolume: 50, muted: false }, false)
    ).toEqual({ volume: 0.25, muted: false })
    expect(pptSessionSound({ volume: 200, muted: false }, master, false)).toEqual({
      volume: 1,
      muted: false
    })
    expect(
      pptSessionSound({ volume: 400, muted: false }, { masterVolume: 80, muted: false }, false)
    ).toEqual({ volume: 1, muted: false })
    expect(pptSessionSound({ volume: -10, muted: false }, master, false)).toEqual({
      volume: 0,
      muted: false
    })
  })

  it('mutes on deck mute, master mute, or Black/KV while keeping the level', () => {
    expect(pptSessionSound({ volume: 30, muted: true }, master, false)).toEqual({
      volume: 0.3,
      muted: true
    })
    expect(
      pptSessionSound({ volume: 30, muted: false }, { masterVolume: 100, muted: true }, false)
    ).toEqual({ volume: 0.3, muted: true })
    expect(pptSessionSound({ volume: 30, muted: false }, master, true)).toEqual({
      volume: 0.3,
      muted: true
    })
  })
})

describe('pptSoundsItself', () => {
  it('is PowerPoint only: Bridgecast plays the sound of its own player', () => {
    expect(pptSoundsItself('native', 'Win32', 'powerpoint')).toBe(true)
    expect(pptSoundsItself('native', 'Win32', 'player')).toBe(false)
    // The level is still the player's own, so Bridgecast adds no gain of its own.
    expect(pptOwnsSound('native', 'Win32')).toBe(true)
  })
})
