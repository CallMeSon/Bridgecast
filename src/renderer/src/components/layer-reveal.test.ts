import { describe, expect, it } from 'vitest'
import type { LayerSpec } from './layers'
import {
  COVER_CUT_MS,
  COVER_FADE_MS,
  FADE_MS,
  SLIDE_LOAD_ERROR,
  SLIDE_LOAD_ERROR_KEPT,
  hasReadyLayer,
  initialLayerReveal,
  nextSettleAt,
  shownOf,
  stepLayerReveal,
  type LayerRevealState
} from './layer-reveal'

const img = (n: number, fit: LayerSpec['fit'] = 'fit'): LayerSpec => ({
  id: `slide://deck/${n}.png`,
  kind: 'image',
  url: `slide://deck/${n}.png`,
  fit
})

const pdf = (n: number, fit: LayerSpec['fit'] = 'fit'): LayerSpec => ({
  id: `p:slide://deck/source.pdf#${n}`,
  kind: 'pdf',
  url: 'slide://deck/source.pdf',
  page: n,
  poster: `slide://deck/${n}.png`,
  fit
})

const video = (
  n: number,
  take = n,
  opts: Partial<Pick<LayerSpec, 'fit' | 'clock'>> = {}
): LayerSpec => ({
  id: `v:slide://deck/${n}.mp4#${take}`,
  kind: 'video',
  url: `slide://deck/${n}.mp4`,
  poster: `slide://deck/${n}.png`,
  take,
  fit: opts.fit ?? 'fit',
  ...(opts.clock ? { clock: opts.clock } : {})
})

const stream = (
  deckId: string,
  source: 'tab' | 'desktop' = 'tab',
  take = 1,
  opts: Partial<Pick<LayerSpec, 'paused' | 'poster' | 'fit'>> = {}
): LayerSpec => ({
  id: source === 'desktop' ? `s:desktop:${deckId}` : `s:${source}:${deckId}#${take}`,
  kind: 'stream',
  source,
  deckId,
  url: opts.poster ?? `slide://${deckId}/001.png`,
  poster: opts.poster ?? `slide://${deckId}/001.png`,
  paused: opts.paused ?? false,
  take,
  fit: opts.fit ?? 'stretch'
})

/** Reveals and settles one picture so tests can start with an earlier good picture on screen. */
function withGoodPicture(spec: LayerSpec = img(1), now = 0): LayerRevealState {
  let s = stepLayerReveal(initialLayerReveal(), { type: 'add', spec, fade: false, now }).state
  const key = s.layers[0].key
  const r = stepLayerReveal(s, { type: 'ready', key, now })
  s = r.state
  if (r.startVideo) {
    s = stepLayerReveal(s, { type: 'presented', key, now }).state
  }
  const at = nextSettleAt(s)!
  return stepLayerReveal(s, { type: 'fadeDone', now: at }).state
}

describe('layer-reveal table: all layer kinds, Cut and Fade, with and without earlier picture', () => {
  const cases: {
    name: string
    spec: LayerSpec | null
    expectedShown: ReturnType<typeof shownOf>
    waitsForPresented?: boolean
  }[] = [
    { name: 'image', spec: img(2), expectedShown: { kind: 'image', url: 'slide://deck/2.png' } },
    { name: 'pdf', spec: pdf(2), expectedShown: { kind: 'image', url: 'slide://deck/2.png' } },
    {
      name: 'video',
      spec: video(2),
      expectedShown: { kind: 'video', url: 'slide://deck/2.mp4' },
      waitsForPresented: true
    },
    {
      name: 'stream (tab)',
      spec: stream('web-1', 'tab', 1),
      expectedShown: { kind: 'video', url: 'slide://web-1/001.png' }
    },
    {
      name: 'stream (desktop)',
      spec: stream('ppt-1', 'desktop', 1),
      expectedShown: { kind: 'video', url: 'slide://ppt-1/001.png' }
    },
    { name: 'none (Black)', spec: null, expectedShown: null }
  ]

  for (const c of cases) {
    for (const fade of [false, true]) {
      const mode = fade ? 'Fade' : 'Cut'

      it(`${c.name} (${mode}, no earlier picture): first layer is always a cut, shown & settled in order`, () => {
        const added = stepLayerReveal(initialLayerReveal(), {
          type: 'add',
          spec: c.spec,
          fade,
          now: 100
        })
        expect(added.changed).toBe(true)
        expect(added.dropped).toEqual([])
        expect(added.state.layers).toHaveLength(1)
        const layer = added.state.layers[0]
        // First layer never fades in, even when fade=true.
        expect(layer.fade).toBe(false)

        if (c.spec === null) {
          expect(layer.ready).toBe(true)
          expect(added.shown).toEqual([{ key: layer.key, media: null }])
          expect(added.warning).toBeNull()
          expect(nextSettleAt(added.state)).toBe(100 + COVER_CUT_MS)
          const done = stepLayerReveal(added.state, { type: 'fadeDone', now: 100 + COVER_CUT_MS })
          expect(done.settled).toEqual([null])
          expect(done.state.layers).toHaveLength(1)
          return
        }

        expect(layer.ready).toBe(false)
        expect(hasReadyLayer(added.state.layers)).toBe(false)
        expect(added.shown).toEqual([])

        const ready = stepLayerReveal(added.state, { type: 'ready', key: layer.key, now: 120 })
        expect(ready.changed).toBe(true)
        expect(ready.state.layers[0].ready).toBe(true)
        expect(ready.warning).toBeNull()

        let settledBase = ready.state
        if (c.waitsForPresented) {
          expect(ready.startVideo?.key).toBe(layer.key)
          expect(ready.shown).toEqual([])
          expect(nextSettleAt(ready.state)).toBeNull()
          const pres = stepLayerReveal(ready.state, {
            type: 'presented',
            key: layer.key,
            now: 140
          })
          expect(pres.shown).toEqual([{ key: layer.key, media: c.expectedShown }])
          expect(nextSettleAt(pres.state)).toBe(140 + COVER_CUT_MS)
          settledBase = pres.state
        } else {
          expect(ready.shown).toEqual([{ key: layer.key, media: c.expectedShown }])
          expect(nextSettleAt(ready.state)).toBe(120 + COVER_CUT_MS)
        }

        const settleAt = nextSettleAt(settledBase)!
        const early = stepLayerReveal(settledBase, { type: 'fadeDone', now: settleAt - 1 })
        expect(early.settled).toEqual([])
        const done = stepLayerReveal(settledBase, { type: 'fadeDone', now: settleAt })
        expect(done.settled).toEqual([c.spec])
        expect(done.state.layers).toHaveLength(1)
        expect(nextSettleAt(done.state)).toBeNull()
      })

      it(`${c.name} (${mode}, with earlier good picture): keeps previous until covered, then drops it`, () => {
        const base = withGoodPicture(img(1), 0)
        const prevKey = base.layers[0].key
        const expectedCoverMs = fade ? COVER_FADE_MS : COVER_CUT_MS
        expect(COVER_FADE_MS).toBe(FADE_MS + COVER_CUT_MS)

        const added = stepLayerReveal(base, { type: 'add', spec: c.spec, fade, now: 1000 })
        expect(added.state.layers).toHaveLength(2)
        const nextLayer = added.state.layers[1]
        expect(nextLayer.fade).toBe(fade)

        let coveredState: LayerRevealState
        let coverStart: number

        if (c.spec === null) {
          expect(nextLayer.ready).toBe(true)
          expect(added.shown).toEqual([{ key: nextLayer.key, media: null }])
          coveredState = added.state
          coverStart = 1000
        } else {
          expect(nextLayer.ready).toBe(false)
          expect(added.state.layers[0]).toMatchObject({ key: prevKey, ready: true })
          const ready = stepLayerReveal(added.state, {
            type: 'ready',
            key: nextLayer.key,
            now: 1020
          })
          expect(ready.state.layers).toHaveLength(2)
          expect(ready.state.layers[0]).toMatchObject({ key: prevKey, ready: true, fade: false })
          expect(ready.state.layers[1]).toMatchObject({ key: nextLayer.key, ready: true, fade })

          if (c.waitsForPresented) {
            expect(ready.shown).toEqual([])
            const pres = stepLayerReveal(ready.state, {
              type: 'presented',
              key: nextLayer.key,
              now: 1050
            })
            expect(pres.shown).toEqual([{ key: nextLayer.key, media: c.expectedShown }])
            coveredState = pres.state
            coverStart = 1050
          } else {
            expect(ready.shown).toEqual([{ key: nextLayer.key, media: c.expectedShown }])
            coveredState = ready.state
            coverStart = 1020
          }
        }

        expect(nextSettleAt(coveredState)).toBe(coverStart + expectedCoverMs)
        // Before fadeDone, previous layer stays underneath.
        const mid = stepLayerReveal(coveredState, {
          type: 'fadeDone',
          now: coverStart + expectedCoverMs - 1
        })
        expect(mid.dropped).toEqual([])
        expect(mid.state.layers).toHaveLength(2)

        // At fadeDone, previous layer is dropped and onSettled fires for the new layer.
        const done = stepLayerReveal(coveredState, {
          type: 'fadeDone',
          now: coverStart + expectedCoverMs
        })
        expect(done.dropped).toEqual([prevKey])
        expect(done.settled).toEqual([c.spec])
        expect(done.state.layers).toHaveLength(1)
        expect(done.state.layers[0].key).toBe(nextLayer.key)
      })
    }
  }
})

describe('layer-reveal: failure paths and operator warning', () => {
  for (const kind of ['image', 'pdf'] as const) {
    const broken = kind === 'image' ? img(2) : pdf(2)

    it(`broken ${kind} with an earlier good picture keeps it, warns operator, and never calls shown/settled`, () => {
      const base = withGoodPicture(img(1), 0)
      const prevKey = base.layers[0].key
      const added = stepLayerReveal(base, { type: 'add', spec: broken, fade: true, now: 500 })
      const badKey = added.state.layers[1].key

      const failed = stepLayerReveal(added.state, { type: 'failed', key: badKey })
      expect(failed.changed).toBe(true)
      expect(failed.dropped).toEqual([badKey])
      expect(failed.state.layers).toEqual(base.layers)
      expect(failed.state.layers[0].key).toBe(prevKey)
      expect(failed.state.warning).toBe(SLIDE_LOAD_ERROR_KEPT)
      expect(failed.warning).toBe(SLIDE_LOAD_ERROR_KEPT)
      expect(failed.shown).toEqual([])
      expect(failed.settled).toEqual([])

      // A second broken slide still emits warning so a dismissed alert reappears.
      const added2 = stepLayerReveal(failed.state, {
        type: 'add',
        spec: kind === 'image' ? img(3) : pdf(3),
        fade: false,
        now: 600
      })
      const failed2 = stepLayerReveal(added2.state, {
        type: 'failed',
        key: added2.state.layers[1].key
      })
      expect(failed2.warning).toBe(SLIDE_LOAD_ERROR_KEPT)
      expect(failed2.state.layers[0].key).toBe(prevKey)

      // Next valid slide clears the warning on reveal.
      const added3 = stepLayerReveal(failed2.state, {
        type: 'add',
        spec: img(4),
        fade: false,
        now: 700
      })
      expect(added3.warning).toBeUndefined()
      expect(added3.state.warning).toBe(SLIDE_LOAD_ERROR_KEPT)
      const ok = stepLayerReveal(added3.state, {
        type: 'ready',
        key: added3.state.layers[1].key,
        now: 720
      })
      expect(ok.warning).toBeNull()
      expect(ok.state.warning).toBeNull()
    })

    it(`broken first ${kind} (no earlier picture) drops it, warns operator, and reports shown(key, null) for outputReady`, () => {
      const added = stepLayerReveal(initialLayerReveal(), {
        type: 'add',
        spec: broken,
        fade: false,
        now: 100
      })
      const badKey = added.state.layers[0].key
      const failed = stepLayerReveal(added.state, { type: 'failed', key: badKey })

      expect(failed.changed).toBe(true)
      expect(failed.dropped).toEqual([badKey])
      expect(failed.state.layers).toEqual([])
      expect(hasReadyLayer(failed.state.layers)).toBe(false)
      expect(failed.warning).toBe(SLIDE_LOAD_ERROR)
      expect(failed.state.warning).toBe(SLIDE_LOAD_ERROR)
      // Lets HDMI/OMT output windows report outputReady instead of staying hidden over the desktop.
      expect(failed.shown).toEqual([{ key: badKey, media: null }])
      expect(failed.settled).toEqual([])

      // Black afterwards clears the warning cleanly.
      const black = stepLayerReveal(failed.state, {
        type: 'add',
        spec: null,
        fade: false,
        now: 200
      })
      expect(black.warning).toBeNull()
      expect(black.state.warning).toBeNull()
      expect(black.state.layers).toHaveLength(1)
      expect(black.state.layers[0].spec).toBeNull()
    })
  }

  it('broken image after Black keeps Black, uses non-kept warning, and does not re-fire shown', () => {
    const black = stepLayerReveal(initialLayerReveal(), {
      type: 'add',
      spec: null,
      fade: false,
      now: 0
    })
    const settled = stepLayerReveal(black.state, { type: 'fadeDone', now: COVER_CUT_MS }).state
    const added = stepLayerReveal(settled, { type: 'add', spec: img(2), fade: false, now: 200 })
    const failed = stepLayerReveal(added.state, { type: 'failed', key: added.state.layers[1].key })

    expect(failed.state.layers).toHaveLength(1)
    expect(failed.state.layers[0].spec).toBeNull()
    expect(failed.warning).toBe(SLIDE_LOAD_ERROR)
    expect(failed.shown).toEqual([])
  })

  it('video failing before ready falls back to poster; poster ready reveals it, poster failed keeps previous picture', () => {
    const base = withGoodPicture(img(1), 0)
    // Poster succeeds
    const addOk = stepLayerReveal(base, { type: 'add', spec: video(2), fade: false, now: 500 })
    const k1 = addOk.state.layers[1].key
    const vf1 = stepLayerReveal(addOk.state, { type: 'videoFailed', key: k1 })
    expect(vf1.changed).toBe(true)
    expect(vf1.releaseVideo).toBe(k1)
    expect(vf1.state.layers[1]).toMatchObject({ key: k1, ready: false, failed: true })
    const posterOk = stepLayerReveal(vf1.state, { type: 'ready', key: k1, now: 520 })
    expect(posterOk.startVideo).toBeUndefined()
    expect(posterOk.shown).toEqual([
      { key: k1, media: { kind: 'image', url: 'slide://deck/2.png' } }
    ])

    // Poster also fails
    const addBad = stepLayerReveal(base, { type: 'add', spec: video(3), fade: false, now: 600 })
    const k2 = addBad.state.layers[1].key
    const vf2 = stepLayerReveal(addBad.state, { type: 'videoFailed', key: k2 })
    const posterBad = stepLayerReveal(vf2.state, { type: 'failed', key: k2 })
    expect(posterBad.dropped).toEqual([k2])
    expect(posterBad.state.layers).toEqual(base.layers)
    expect(posterBad.warning).toBe(SLIDE_LOAD_ERROR_KEPT)
    expect(posterBad.shown).toEqual([])
  })

  it('a slow video goes on screen with its still, then starts when it has loaded', () => {
    const base = stepLayerReveal(initialLayerReveal(), {
      type: 'add',
      spec: video(1),
      fade: false,
      now: 0
    }).state
    const k = base.layers[0].key
    const standin = stepLayerReveal(base, { type: 'standin', key: k, now: 150 })
    expect(standin.state.layers[0]).toMatchObject({ ready: true, standin: true })
    expect(standin.startVideo).toBeUndefined()
    expect(standin.shown).toHaveLength(1)
    const loaded = stepLayerReveal(standin.state, { type: 'ready', key: k, now: 900 })
    expect(loaded.startVideo?.key).toBe(k)
    expect(loaded.changed).toBe(true)
    // A second load event starts nothing again, and a video already loading keeps its still.
    expect(stepLayerReveal(loaded.state, { type: 'ready', key: k, now: 910 }).startVideo).toBe(
      undefined
    )
    const superseded = stepLayerReveal(standin.state, {
      type: 'add',
      spec: img(2),
      fade: false,
      now: 500
    }).state
    expect(
      stepLayerReveal(superseded, { type: 'ready', key: k, now: 600 }).startVideo
    ).toBeUndefined()
    const stuck = stepLayerReveal(standin.state, { type: 'videoFailed', key: k })
    expect(stuck.releaseVideo).toBe(k)
  })

  it('video failing after ready stays on screen with poster and ignores late failed/ready events', () => {
    const base = withGoodPicture(img(1), 0)
    const added = stepLayerReveal(base, { type: 'add', spec: video(2), fade: false, now: 500 })
    const k = added.state.layers[1].key
    const ready = stepLayerReveal(added.state, { type: 'ready', key: k, now: 510 })
    const vf = stepLayerReveal(ready.state, { type: 'videoFailed', key: k })
    expect(vf.releaseVideo).toBe(k)
    expect(vf.state.layers[1]).toMatchObject({ key: k, ready: true, failed: true })

    // Presented reports the poster image now that the video failed.
    const pres = stepLayerReveal(vf.state, { type: 'presented', key: k, now: 550 })
    expect(pres.shown).toEqual([{ key: k, media: { kind: 'image', url: 'slide://deck/2.png' } }])

    // Late ready/failed on an already-ready layer are no-ops.
    expect(stepLayerReveal(pres.state, { type: 'ready', key: k, now: 560 }).changed).toBe(false)
    expect(stepLayerReveal(pres.state, { type: 'failed', key: k }).changed).toBe(false)
  })
})

describe('layer-reveal: ordering of ready, failed, late, replaced, removed, fadeDone', () => {
  it('replaced while pending drops superseded layer immediately and ignores all late events for it', () => {
    const base = withGoodPicture(img(1), 0)
    const addB = stepLayerReveal(base, { type: 'add', spec: img(2), fade: false, now: 100 })
    const keyB = addB.state.layers[1].key

    const addC = stepLayerReveal(addB.state, { type: 'add', spec: img(3), fade: false, now: 110 })
    const keyC = addC.state.layers[1].key
    expect(addC.dropped).toEqual([keyB])
    expect(addC.state.layers.map((l) => l.key)).toEqual([base.layers[0].key, keyC])

    // Late ready, failed, videoFailed, presented for superseded keyB are all ignored.
    for (const ev of [
      { type: 'ready' as const, key: keyB, now: 120 },
      { type: 'failed' as const, key: keyB },
      { type: 'videoFailed' as const, key: keyB },
      { type: 'presented' as const, key: keyB, now: 120 }
    ]) {
      const res = stepLayerReveal(addC.state, ev)
      expect(res.state).toBe(addC.state)
      expect(res.changed).toBe(false)
      expect(res.dropped).toEqual([])
      expect(res.shown).toEqual([])
      expect(res.settled).toEqual([])
      expect(res.warning).toBeUndefined()
    }
  })

  it('rapid Fade replacement (A -> B fading -> C ready) drops A, suppresses B settle, settles C', () => {
    const base = withGoodPicture(img(1), 0)
    const keyA = base.layers[0].key

    // B becomes ready at t=100 with Fade (settles at 400)
    let s = stepLayerReveal(base, { type: 'add', spec: img(2), fade: true, now: 90 }).state
    const keyB = s.layers[1].key
    s = stepLayerReveal(s, { type: 'ready', key: keyB, now: 100 }).state
    expect(s.layers.map((l) => l.key)).toEqual([keyA, keyB])
    expect(nextSettleAt(s)).toBe(100 + COVER_FADE_MS)

    // C added at t=150 and ready at t=160 while B is still fading (C settles at 460)
    s = stepLayerReveal(s, { type: 'add', spec: img(3), fade: true, now: 150 }).state
    const keyC = s.layers[2].key
    const readyC = stepLayerReveal(s, { type: 'ready', key: keyC, now: 160 })
    expect(readyC.dropped).toEqual([keyA])
    expect(readyC.state.layers.map((l) => ({ key: l.key, fade: l.fade, ready: l.ready }))).toEqual([
      { key: keyB, fade: false, ready: true },
      { key: keyC, fade: true, ready: true }
    ])

    // At t=400 (B's settle time): B is NOT dropped and onSettled(B) does NOT fire because C is on top.
    const atB = stepLayerReveal(readyC.state, { type: 'fadeDone', now: 100 + COVER_FADE_MS })
    expect(atB.dropped).toEqual([])
    expect(atB.settled).toEqual([])
    expect(atB.state.layers.map((l) => l.key)).toEqual([keyB, keyC])

    // At t=460 (C's settle time): B is dropped and onSettled(C) fires.
    const atC = stepLayerReveal(atB.state, { type: 'fadeDone', now: 160 + COVER_FADE_MS })
    expect(atC.dropped).toEqual([keyB])
    expect(atC.settled).toEqual([img(3)])
    expect(atC.state.layers.map((l) => l.key)).toEqual([keyC])
  })

  it('failed replacement during an active Fade leaves the fading layer to settle cleanly', () => {
    const base = withGoodPicture(img(1), 0)
    const keyA = base.layers[0].key

    let s = stepLayerReveal(base, { type: 'add', spec: img(2), fade: true, now: 90 }).state
    const keyB = s.layers[1].key
    s = stepLayerReveal(s, { type: 'ready', key: keyB, now: 100 }).state

    s = stepLayerReveal(s, { type: 'add', spec: img(3), fade: true, now: 150 }).state
    const keyC = s.layers[2].key
    const failedC = stepLayerReveal(s, { type: 'failed', key: keyC })
    expect(failedC.dropped).toEqual([keyC])
    expect(failedC.warning).toBe(SLIDE_LOAD_ERROR_KEPT)
    expect(failedC.state.layers.map((l) => l.key)).toEqual([keyA, keyB])

    const atB = stepLayerReveal(failedC.state, { type: 'fadeDone', now: 100 + COVER_FADE_MS })
    expect(atB.dropped).toEqual([keyA])
    expect(atB.settled).toEqual([img(2)])
    expect(atB.state.layers.map((l) => l.key)).toEqual([keyB])
  })

  it('same-id in-place update keeps video without replaying and syncs clock only when ready and not failed', () => {
    const clock1 = { playing: true, at: 0, since: 1000, seek: 0, loop: false, duration: 30 }
    const clock2 = { playing: false, at: 5, since: 6000, seek: 1, loop: false, duration: 30 }
    const v1 = video(1, 1, { fit: 'fit', clock: clock1 })
    const base = withGoodPicture(v1, 0)
    const key = base.layers[0].key

    // Identical spec is a no-op (same state reference).
    const same = stepLayerReveal(base, { type: 'add', spec: { ...v1 }, fade: false, now: 100 })
    expect(same.state).toBe(base)
    expect(same.changed).toBe(false)

    // Fit + clock update in place: same key, no fade, syncVideo returned.
    const v2 = video(1, 1, { fit: 'fill', clock: clock2 })
    const upd = stepLayerReveal(base, { type: 'add', spec: v2, fade: true, now: 200 })
    expect(upd.changed).toBe(true)
    expect(upd.dropped).toEqual([])
    expect(upd.state.layers).toHaveLength(1)
    expect(upd.state.layers[0].key).toBe(key)
    expect(upd.state.layers[0].spec?.fit).toBe('fill')
    expect(upd.state.layers[0].spec?.clock).toEqual(clock2)
    expect(upd.syncVideo?.key).toBe(key)

    // Stream poster and pause update in place too.
    const sBase = withGoodPicture(stream('web-1', 'tab', 1, { paused: false }), 0)
    const sUpd = stepLayerReveal(sBase, {
      type: 'add',
      spec: stream('web-1', 'tab', 1, { paused: true, poster: 'slide://web-1/001.png?v=2' }),
      fade: true,
      now: 300
    })
    expect(sUpd.changed).toBe(true)
    expect(sUpd.state.layers).toHaveLength(1)
    expect(sUpd.state.layers[0].spec?.paused).toBe(true)
    expect(sUpd.state.layers[0].spec?.poster).toBe('slide://web-1/001.png?v=2')
  })

  it('explicit remove drops the layer and its pending settle and ignores late events', () => {
    const base = withGoodPicture(img(1), 0)
    const addB = stepLayerReveal(base, { type: 'add', spec: img(2), fade: true, now: 100 })
    const keyB = addB.state.layers[1].key
    const readyB = stepLayerReveal(addB.state, { type: 'ready', key: keyB, now: 110 })

    const rem = stepLayerReveal(readyB.state, { type: 'remove', key: keyB })
    expect(rem.changed).toBe(true)
    expect(rem.dropped).toEqual([keyB])
    expect(rem.state.layers.map((l) => l.key)).toEqual([base.layers[0].key])
    expect(nextSettleAt(rem.state)).toBeNull()

    // Duplicate remove or late fadeDone are no-ops.
    expect(stepLayerReveal(rem.state, { type: 'remove', key: keyB }).changed).toBe(false)
    expect(stepLayerReveal(rem.state, { type: 'fadeDone', now: 1000 }).settled).toEqual([])
  })

  it('duplicate ready, duplicate presented, and duplicate videoFailed are no-ops', () => {
    const base = withGoodPicture(img(1), 0)
    const added = stepLayerReveal(base, { type: 'add', spec: video(2), fade: false, now: 100 })
    const key = added.state.layers[1].key
    const r1 = stepLayerReveal(added.state, { type: 'ready', key, now: 110 })
    expect(stepLayerReveal(r1.state, { type: 'ready', key, now: 115 }).state).toBe(r1.state)

    const p1 = stepLayerReveal(r1.state, { type: 'presented', key, now: 130 })
    expect(stepLayerReveal(p1.state, { type: 'presented', key, now: 135 }).state).toBe(p1.state)

    const vf1 = stepLayerReveal(p1.state, { type: 'videoFailed', key })
    expect(stepLayerReveal(vf1.state, { type: 'videoFailed', key }).state).toBe(vf1.state)
  })
})
