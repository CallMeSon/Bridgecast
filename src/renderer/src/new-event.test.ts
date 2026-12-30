import { describe, expect, it } from 'vitest'
import {
  addDeckFiles,
  canvasChoices,
  canvasOfChoice,
  checkEventName,
  deckFileFacts,
  deckFileKind,
  EVENT_NAME_MAX,
  NEW_EVENT_CANVAS_CHOICE
} from './new-event'

describe('addDeckFiles', () => {
  const f = (name: string, size = 1): { name: string; size: number } => ({ name, size })

  it('keeps only PPTX, PPT, PDF, image and video files and counts the rest', () => {
    const r = addDeckFiles([], [f('a.pptx'), f('b.PPT'), f('c.pdf'), f('notes.txt'), f('d.png')])
    expect(r.files.map((x) => x.name)).toEqual(['a.pptx', 'b.PPT', 'c.pdf', 'd.png'])
    expect(r.skipped).toBe(1)
  })

  it('keeps video files too and counts the unsupported ones', () => {
    const r = addDeckFiles([], [f('a.mp4'), f('b.webm'), f('c.pptx'), f('d.mov'), f('e.avi')])
    expect(r.files.map((x) => x.name)).toEqual(['a.mp4', 'b.webm', 'c.pptx', 'd.mov'])
    expect(r.skipped).toBe(1)
  })

  it('orders names naturally and never lists the same file twice', () => {
    const first = addDeckFiles([], [f('10 Closing.pdf'), f('2 Opening.pptx')])
    expect(first.files.map((x) => x.name)).toEqual(['2 Opening.pptx', '10 Closing.pdf'])
    const again = addDeckFiles(first.files, [f('2 Opening.pptx'), f('2 Opening.pptx', 9)])
    expect(again.files).toHaveLength(3)
    expect(again.skipped).toBe(0)
  })
})

describe('checkEventName', () => {
  it('trims', () => {
    expect(checkEventName('  Gala  ')).toEqual({ ok: true, name: 'Gala' })
  })
  it('refuses empty and blank', () => {
    expect(checkEventName('').ok).toBe(false)
    expect(checkEventName('   ').ok).toBe(false)
  })
  it('refuses too long, accepts the limit', () => {
    expect(checkEventName('a'.repeat(EVENT_NAME_MAX)).ok).toBe(true)
    expect(checkEventName('a'.repeat(EVENT_NAME_MAX + 1)).ok).toBe(false)
  })
  it('refuses a duplicate, ignoring case and spaces', () => {
    expect(checkEventName(' gala ', ['Gala']).ok).toBe(false)
  })
})

describe('NEW_EVENT_CANVAS_CHOICE', () => {
  it('starts a new event at Full HD even when the machine default is a custom size', () => {
    const machine = { width: 2000, height: 1000 }
    expect(canvasChoices(machine, null).some((c) => c.value === NEW_EVENT_CANVAS_CHOICE)).toBe(true)
    expect(canvasOfChoice(NEW_EVENT_CANVAS_CHOICE, { width: '', height: '' }, null)).toEqual({
      ok: true,
      canvas: { width: 1920, height: 1080 }
    })
  })
})

describe('canvasChoices', () => {
  it('lists the default with its size, the presets, the display and Custom', () => {
    const list = canvasChoices({ width: 1920, height: 1080 }, { width: 2560, height: 1440 })
    expect(list.map((c) => c.value)).toEqual([
      'default',
      '1920x1080',
      '2560x1440',
      '3840x2160',
      '1280x720',
      'match',
      'custom'
    ])
    expect(list[0].label).toBe('Default (1920×1080)')
    expect(list[2]).toEqual({ value: '2560x1440', label: '2K QHD (2560×1440)' })
    expect(list[5]).toEqual({ value: 'match', label: 'Match HDMI display (2560×1440)' })
  })

  it('disables Match HDMI display without a display', () => {
    const match = canvasChoices(null, null).find((c) => c.value === 'match')
    expect(match?.disabled).toBe(true)
  })
})

describe('canvasOfChoice', () => {
  const none = { width: '', height: '' }

  it('gives null for the default, and the size of a preset or the display', () => {
    expect(canvasOfChoice('default', none, null)).toEqual({ ok: true, canvas: null })
    expect(canvasOfChoice('2560x1440', none, null)).toEqual({
      ok: true,
      canvas: { width: 2560, height: 1440 }
    })
    expect(canvasOfChoice('3840x2160', none, null)).toEqual({
      ok: true,
      canvas: { width: 3840, height: 2160 }
    })
    expect(canvasOfChoice('match', none, { width: 2560, height: 1440 })).toEqual({
      ok: true,
      canvas: { width: 2560, height: 1440 }
    })
  })

  it('rounds a custom size down to even sides and refuses an invalid one', () => {
    expect(canvasOfChoice('custom', { width: '3841', height: '1081' }, null)).toEqual({
      ok: true,
      canvas: { width: 3840, height: 1080 }
    })
    expect(canvasOfChoice('custom', { width: '', height: '1080' }, null).ok).toBe(false)
    expect(canvasOfChoice('match', none, null).ok).toBe(false)
  })
})

describe('a listed file', () => {
  it('has the icon of its type', () => {
    expect(['a.PPT', 'a.pptx', 'a.pdf', 'a.jpeg', 'a.mkv'].map(deckFileKind)).toEqual([
      'ppt',
      'ppt',
      'pdf',
      'image',
      'video'
    ])
  })

  it('says its type and size', () => {
    expect(deckFileFacts({ name: 'Opening.pptx', size: 2.4 * 1024 ** 2 })).toBe('PPTX · 2.4 MB')
    expect(deckFileFacts({ name: 'a.v2.pdf', size: 3000 })).toBe('PDF · 3 KB')
    expect(deckFileFacts({ name: 'empty.png', size: 0 })).toBe('PNG · 0 B')
  })
})
