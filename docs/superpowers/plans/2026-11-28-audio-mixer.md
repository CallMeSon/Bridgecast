# Audio Mixer Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deck volume up to 400% (+12 dB), an always-on brick-wall limiter at the end of the sound path, and an Audio Mixer panel (Master strip plus one strip per deck) with a Program meter that shows dBFS zones, peak hold and a CLIP light.

**Architecture:** Pure logic first (`sanitizeVolume` max, gain 0-4, dB/zone/peak-hold/clip-latch helpers, limiter DSP core) in `src/shared/`, all unit tested in node. `OutputAudio` gets a limiter AudioWorklet between the gain node and every consumer (destination, OMT tap, analyser) and a `levels()` read. The mixer is a self-contained `AudioMixer` component (props only) mounted as a third right-panel tab "Audio"; the later dockable-layout plan moves the same component into a dockview panel. PowerPoint's sound route mode is broadcast from main so decks whose sound bypasses Web Audio show a "cannot boost" note.

**Tech Stack:** Electron, React 19, TypeScript, Web Audio (`AudioWorklet`), Vitest (node env, no jsdom), Playwright-driven Electron e2e.

**Spec:** `docs/superpowers/specs/2026-11-28-audio-mixer-design.md`

## Global Constraints

- Web Audio only; no new dependency. The limiter is an AudioWorklet, not `DynamicsCompressorNode`.
- Deck volume 0-400 (integer, saved per deck, older saved decks keep their value, a hand-edited value above 400 clamps to 400). `masterVolume` stays 0-100. `sanitizeVolume` `max` parameter defaults to 100.
- `effectiveGain` returns 0-4. `OutputAudio.setGain` clamps 0-4. The clamp to 1 lives only in `fallbackVolume` (`src/main/slideshow/audio-pipe.ts`) and in `OutputAudio.elementVolume()` (`HTMLMediaElement.volume` throws above 1).
- Sound path in every `OutputAudio`: `sources -> GainNode -> limiter -> { destination, OMT tap, analyser }`. All three move after the limiter.
- Limiter: sample-peak, lookahead about 5 ms, ceiling -1 dBFS, release about 150 ms, transparent below the ceiling (gain exactly 1, output bit-identical to the delayed input). No output sample above the ceiling. Worklet reports pre-limiter peak and gain reduction at the meter rate. If the worklet fails to load: hard clamp of the gain to 1 (no boost), the mixer shows a note, sound never stops.
- Zones (dBFS): above 0 clip (red); -12 to 0 safety (orange); -28 to -12 target (yellow) with a marked line at -20; -60 to -28 low (green); below -60 noise (grey). Peak hold about 1.5 s, then fall. Meter floor stays `METER_FLOOR_DB = -60`.
- CLIP light latches when the pre-limiter peak reaches 0 dBFS; clears on click or when the on-air deck changes. Tooltip text exactly: "Sound too loud: the limiter is holding it. Lower this deck."
- Fallback note text exactly: "Boost above 100% does not apply to this deck right now." Native decks only, route modes `fallback` and `device`.
- Meter 25 Hz DOM writes (no React render per tick). State is stated with text, not colour alone (Muted, No sound).
- Mixer panel carries `data-no-shortcuts`. Faders: arrows 1%, PageUp/PageDown 10%, double-click resets a deck to 100%, detent mark at 100%.
- Dark palette is pinned: do not touch it. UI tasks: the implementer loads the `impeccable` skill and follows `DESIGN.md` and `PRODUCT.md`. Zone colours are new tokens built beside the palette, not edits to it.
- Tests: Vitest node env, no jsdom; logic lives in plain `.ts`. UI is proven by e2e. Check Context7 for Web Audio `AudioWorkletProcessor` / `AudioWorkletNode` before writing the worklet and its node options.
- Commits: `git -c user.name="Gerson Sebastian" -c user.email="sebastiangerson24@gmail.com" commit ...`, no Claude attribution, stage only your own files. Branch `feat/audio-mixer-layout` stays checked out. Lint has 8 known errors; add none.

## Review Focus

1. A 100% deck at a normal level (peak below -1 dBFS) must pass the limiter bit-identical, in the unit test and through `OutputAudio` (the limiter adds 5 ms of delay to all sound; web and video sync must not be audibly affected).
2. Mono input, silence, all-zero blocks, NaN or Infinity samples, and a first block shorter than the lookahead must not produce NaN, clicks or a stuck gain.
3. A deck saved with volume 0, 250, 400, 9999, -5, a string or a missing `audio` field loads to a sane 0-400 value; master never exceeds 100.
4. The limiter module failing to load (blocked URL, rejected `addModule`) keeps sound playing at gain clamped to 1, and sets a flag the mixer shows.
5. Mixer with zero decks, a deck list longer than the panel (sideways scroll), on-air deck not in the current event (no strip lit), decks with no sound (strip present, dimmed), and the tab hidden (timers stop).

---

### Task 1: Gain range 0-4 and sanitize max

**Files:**
- Modify: `src/shared/audio-levels.ts` (`sanitizeVolume` line 13, `sanitizeDeckAudio` ~line 25, `effectiveGain` line 34)
- Modify: `src/main/slideshow/audio-pipe.ts` (`fallbackVolume`, line ~237)
- Test: `src/shared/audio-levels.test.ts`, `src/main/slideshow/audio-pipe.test.ts` (`describe('fallbackVolume')` ~line 243)

**Interfaces:**
- Produces: `export const DECK_VOLUME_MAX = 400`, `export const MASTER_VOLUME_MAX = 100`, `sanitizeVolume(raw: unknown, fallback = 100, max = 100): number`, `effectiveGain(deck, master): number` (0-4), `export function gainToDb(gain: number): number` is NOT here (Task 2). `settings.ts` `masterVolume` call stays `sanitizeVolume(a.masterVolume, DEFAULT_AUDIO.masterVolume)` (default max 100, no change).

- [ ] **Step 1: Write the failing tests** in `audio-levels.test.ts`:
  - `sanitizeVolume(250, 100, 400) === 250`; `sanitizeVolume(9999, 100, 400) === 400`; `sanitizeVolume(-5, 100, 400) === 0`; `sanitizeVolume(250) === 100` (default max); `sanitizeVolume('x', 100, 400) === 100`; `sanitizeVolume(NaN, 7, 400) === 7`.
  - `sanitizeDeckAudio({ volume: 400, muted: false }).volume === 400`; `{ volume: 5000 }` gives 400; `undefined` gives `{ volume: 100, muted: false }`.
  - `effectiveGain({ volume: 400, muted: false }, { masterVolume: 100, muted: false }) === 4`; `{250}` with master 80 gives `2`; muted deck gives 0; muted master gives 0.
  In `audio-pipe.test.ts` under `fallbackVolume`: a native live deck with volume 400 and master 100 returns `1`; volume 250, master 40 returns `1`; volume 50, master 100 returns `0.5`.
- [ ] **Step 2: Run** `npx vitest run src/shared/audio-levels.test.ts src/main/slideshow/audio-pipe.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `sanitizeVolume` clamps to `[0, max]`; `sanitizeDeckAudio` passes `DECK_VOLUME_MAX`; `effectiveGain` unchanged formula (now returns up to 4), doc comment says 0-4; `fallbackVolume` wraps the result in `Math.min(1, ...)` with a one-line comment (PowerPoint's session volume maxes at 1).
- [ ] **Step 4: Run** the same command plus `npx vitest run src/shared/settings.test.ts`. Expected: PASS (master still clamps to 100).
- [ ] **Step 5: Commit** `feat(audio): deck volume up to 400%`.

---

### Task 2: dBFS, zones, peak hold, clip latch helpers

**Files:**
- Modify: `src/shared/audio-meter.ts`
- Test: `src/shared/audio-meter.test.ts`

**Interfaces:**
- Produces (all pure, exported):
  - `export const ZONE_CLIP_DB = 0`, `ZONE_SAFETY_DB = -12`, `ZONE_TARGET_DB = -28`, `ZONE_LOW_DB = -60` (= `METER_FLOOR_DB`), `TARGET_LINE_DB = -20`, `PEAK_HOLD_MS = 1500`.
  - `export type Zone = 'clip' | 'safety' | 'target' | 'low' | 'noise'`
  - `toDb(linear: number): number` (`-Infinity` for 0 or non-finite or negative)
  - `fromDb(db: number): number`
  - `zoneOf(db: number): Zone`
  - `dbFill(db: number): number` (0-1 position on the -60..0 scale; same mapping as `meterFill`)
  - `peakHoldStep(state: { value: number; heldAt: number }, level: number, now: number, fall?: number): { value: number; heldAt: number }` (level >= value renews hold; after `PEAK_HOLD_MS` the value falls by `fall` (default 0.02 fill units) per call)
  - `clipLatchStep(latched: boolean, prePeakLinear: number): boolean` (true when `toDb(prePeakLinear) >= 0` or already true)
  - `formatDb(db: number): string` (`'-∞'` below -60 else one decimal, e.g. `'-8.0'`)
  - `gainToDb(gain: number): number` (same as `toDb`; deck strips show `+8 dB`), `formatDeckDb(volumePercent: number): string` (`'+12 dB'` for 400, `'0 dB'` for 100, `'-∞'` for 0)

- [ ] **Step 1: Write the failing tests** (names and assertions):
  - `toDb: 1 -> 0, 0.5 -> about -6.02 (toBeCloseTo(-6.02, 2)), 0 -> -Infinity, NaN -> -Infinity`.
  - `zoneOf boundaries`: `zoneOf(0.1) === 'clip'`, `zoneOf(0) === 'safety'`, `zoneOf(-12) === 'target'`, `zoneOf(-12.01) === 'target'`, `zoneOf(-11.99) === 'safety'`, `zoneOf(-28) === 'low'`, `zoneOf(-28.01) === 'low'`, `zoneOf(-60) === 'noise'`, `zoneOf(-60.01) === 'noise'`, `zoneOf(-Infinity) === 'noise'`. (Boundary rule: a level exactly on a lower edge belongs to the zone below it, except 0 which is safety. Test the rule once and state it in the doc comment.)
  - `dbFill(-60) === 0`, `dbFill(0) === 1`, `dbFill(-20)` toBeCloseTo(2/3, 5), and `dbFill(toDb(x))` equals `meterFill(x)` for x in [0.001, 0.1, 1].
  - `peakHoldStep holds`: from `{ value: 0.8, heldAt: 0 }` with level 0.3 at now 1400 the value stays 0.8; at now 1600 it is `0.78`; a level 0.9 at any time returns `{ value: 0.9, heldAt: now }`.
  - `clipLatchStep: (false, 0.5) -> false; (false, 1) -> true; (false, 1.4) -> true; (true, 0.1) -> true`.
  - `formatDb(-8) === '-8.0'`, `formatDb(-Infinity) === '-∞'`, `formatDeckDb(400) === '+12 dB'`, `formatDeckDb(100) === '0 dB'`, `formatDeckDb(250) === '+8 dB'`, `formatDeckDb(0) === '-∞ dB'`.
- [ ] **Step 2: Run** `npx vitest run src/shared/audio-meter.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the exports above in `audio-meter.ts`; keep `rms`, `meterFill`, `meterStep` unchanged.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(audio): dBFS zone, peak hold and clip latch helpers`.

---

### Task 3: Limiter DSP core

**Files:**
- Create: `src/shared/limiter.ts`
- Test: `src/shared/limiter.test.ts`

**Interfaces:**
- Produces:
  - `export const LIMITER_CEILING_DB = -1`, `LIMITER_LOOKAHEAD_MS = 5`, `LIMITER_RELEASE_MS = 150`
  - `export class Limiter { constructor(sampleRate: number, channels = 2); readonly latency: number; process(input: Float32Array[], output: Float32Array[], frames: number): { prePeak: number; minGain: number } }` where `input`/`output` are one array per channel (the AudioWorklet layout), `latency` is the lookahead in samples (`Math.round(sampleRate * 0.005)`), `prePeak` is the largest `|sample|` of this call's input, `minGain` the lowest applied gain of this call (1 when untouched). Stereo-linked: one gain for all channels. `input` may alias `output`.

- [ ] **Step 1: Write the failing tests** (48 kHz, 2 channels, helper that runs a signal through `process` in 128-frame blocks and returns the output, flushing `latency` extra zero frames):
  - `silence: all-zero in -> all-zero out, no NaN, minGain 1`.
  - `below the ceiling passes bit-identical`: sine amplitude 0.5 (about -6 dBFS), 1 s; output sample `i + latency` equals input sample `i` exactly (`toBe`), `minGain === 1`.
  - `sine at +12 dB never exceeds the ceiling`: amplitude 4 (400%), 1 s; `max |out| <= 10 ** (-1/20) + 1e-6`; output is not all zero (RMS > 0.3) so it limits and does not mute.
  - `impulse`: a single sample of 8 at frame 1000, zeros elsewhere; `max |out| <= ceiling + 1e-6`.
  - `release returns to transparent`: loud burst (amplitude 4, 100 ms) then 2 s of amplitude 0.1 sine; the last 100 ms of output equals the delayed input exactly (`toBe`), and `minGain` of a call 300 ms after the burst is above 0.99.
  - `ratio respected: a signal slightly over the ceiling (amplitude 1.0) is reduced by about 0.89 (toBeCloseTo(10 ** (-1/20), 2)) at its peaks`.
  - `mono (channels = 1) works and NaN/Infinity input does not poison the gain`: process a block containing `NaN` then 0.5-amplitude sine; later output samples are finite and equal the delayed input.
  - `block size independence`: the same signal in 128-frame and 37-frame blocks gives identical output.
  - `latency === 240` at 48000.
- [ ] **Step 2: Run** `npx vitest run src/shared/limiter.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement `Limiter`** in `src/shared/limiter.ts`. The tests do not determine the algorithm, so use this one (state the final constants in a comment):

```ts
// ceiling = 10 ** (-1/20); N = latency
// per frame i:
//   peak = max over channels |x[c][i]|            (non-finite -> treated as 0 and written as 0)
//   req  = peak > ceiling ? ceiling / peak : 1     (instantaneous gain this sample needs)
//   push x into per-channel delay line of length N; read the sample N frames old
//   m = min(req over the last N frames)            (sliding-window minimum, monotonic deque)
//   env = m < env ? m : env + (1 - env) * (1 - exp(-1 / (RELEASE_S * sr)))   // instant down, slow up
//   if (m === 1 && env > 1 - 1e-6) env = 1
//   g = mean(env over the last N frames)           (boxcar via running sum + ring; this ramps the
//                                                   gain down linearly over the lookahead, so it
//                                                   reaches <= req exactly when the peak leaves
//                                                   the delay line, and stays <= req afterwards)
//   if every env in the ring === 1 then g = 1 exactly (track a counter of non-1 entries)
//   out[c][i] = delayed[c] * g
```

  Running sum drift is avoided by the "all env are 1 -> g = 1" rule; do not rely on float equality elsewhere.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(audio): lookahead peak limiter core`.

---

### Task 4: Limiter worklet and the OutputAudio graph

**Files:**
- Create: `src/renderer/src/limiter.worklet.ts` (pattern: `src/renderer/src/omt-tap.worklet.ts`; it imports `../../shared/limiter`, as `pcm-source.worklet.ts` imports `./pcm-ring`)
- Modify: `src/renderer/src/output-audio.ts` (options ~10-21, `applyLocal` 107, `addTap` 143, `signal` 343, `setGain` 350, `open` 395, `addAnalyser` 404, `close` 371, `elementVolume` 125)
- Test: `src/renderer/src/output-audio.test.ts` (extend `fakeContext` at line 6 and `fakeTapNode` at 288)

**Interfaces:**
- Consumes: `Limiter` (Task 3), `toDb` (Task 2).
- Produces:
  - `OutputAudioOptions` gains `limiterModuleUrl?: string` and `makeLimiterNode?: (ctx: AudioContext) => AudioWorkletNode` (tests pass a fake). The worklet processor name is `'limiter'`; it posts `{ prePeak: number, minGain: number }` every 1920 frames (40 ms), `prePeak` being the maximum since the last post.
  - `OutputAudio.limiterFailed: boolean` (true when the module did not load).
  - `OutputAudio.levels(): { rms: number; peak: number; prePeak: number; reduction: number }`: `rms` and `peak` from one `getFloatTimeDomainData` read of the post-limiter analyser; `prePeak` the largest pre-limiter peak posted since the previous `levels()` call (then reset to 0); `reduction` the latest `minGain` (1 = none). `signal()` becomes `levels().rms` is NOT used (it would consume `prePeak`); keep `signal()` as its own read.
  - `setGain` clamps 0-4; when `limiterFailed`, the node gain target is `Math.min(1, gain)`.
  - `elementVolume()` returns `Math.min(1, gain)` (or 0 when not local).

- [ ] **Step 1: Write the failing tests** in `output-audio.test.ts` (the fake context needs `createAnalyser` returning `{ fftSize, getFloatTimeDomainData, connect, disconnect }`; today analyser creation throws inside a try, so only the new tests need it):
  - `setGain clamps to 0-4`: `setGain(9)` then expect `gainNode.gain.setTargetAtTime` last called with `(4, 12.5, 0.015)`; `setGain(-1)` gives 0.
  - `the limiter sits between the gain and every consumer`: after `attach` + `setPlan({ local: true, tap: true }, port)`, the gain node connects only to the limiter node, the limiter node connects to `destination`, the OMT tap node and the analyser, and the gain node has no direct connection to `destination` or the tap.
  - `local:false disconnects the limiter from the destination` (replaces the gain-to-destination assertion at line 317).
  - `a limiter module that fails to load clamps the gain to 1, sets limiterFailed, and sound still reaches the destination`: `setGain(3)` yields `setTargetAtTime(1, ...)`; the gain node connects straight to `destination`.
  - `setGain(3) after a failed limiter, then nothing breaks when the module never resolves` is not needed; instead `a limiter that loads late is inserted once and the gain target returns to the full value`.
  - `levels() returns rms, peak and the pre-limiter peak since the last call`: fake analyser fills `[0.5, -0.8, 0, 0]`; fake limiter port posts `{ prePeak: 2.5, minGain: 0.4 }` then `{ prePeak: 1.1, minGain: 0.6 }`; first `levels()` gives `peak 0.8`, `prePeak 2.5`, `reduction 0.6`; second gives `prePeak 0`.
  - `levels() is all zero without a context`.
  - `a fallback element's volume never exceeds 1 even at gain 4` (`setGain(4)` then `video.volume === 1`).
  - Update every existing assertion that expected `gainNode.connect(destination)` to expect the limiter path.
- [ ] **Step 2: Run** `npx vitest run src/renderer/src/output-audio.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Check Context7 for `AudioWorkletNode` options (`numberOfInputs: 1, numberOfOutputs: 1, outputChannelCount: [2]`, `channelCountMode: 'explicit'`) before writing.
  - Worklet: `class LimiterProcessor extends AudioWorkletProcessor`, one `Limiter(sampleRate, 2)`; `process(inputs, outputs)` calls `limiter.process`, handles a missing input by returning true with silent output, accumulates `prePeak`/`minGain`, posts every 1920 frames; `registerProcessor('limiter', ...)`.
  - `OutputAudio`: `open()` creates the gain node and, if `limiterModuleUrl` or `makeLimiterNode` is set, `addModule` then builds the limiter node (async, like `loadTap`); introduce one private `out: AudioNode` that is the limiter node once ready, else the gain node. `applyLocal`, `addTap` and `addAnalyser` connect from `this.out`. When the limiter becomes ready, move existing connections: disconnect gain from destination/tap/analyser, connect gain to limiter, limiter to the same three. Failure path: `limiterFailed = true`, `console.warn('[audio] limiter could not be loaded, boost is off:', e)`, gain clamp applies.
  - `levels()` and `signal()` as in Interfaces; `close()` clears the limiter node and port handler.
- [ ] **Step 4: Run** `npx vitest run src/renderer/src/output-audio.test.ts` then `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(audio): always-on limiter after the gain stage`.

---

### Task 5: Wire the limiter into every window

**Files:**
- Modify: `src/renderer/src/OutputView.tsx` (imports line 10-11, options ~94, gain ~220)
- Modify: `src/renderer/src/use-monitor-sound.ts` (import line 9, `new OutputAudio(...)` line 29)
- Modify: `src/renderer/src/model.ts` (`outputGain` doc ~line 380)
- Test: `src/renderer/src/model.test.ts`

**Interfaces:**
- Consumes: `limiter.worklet.ts` (Task 4), `OutputAudioOptions.limiterModuleUrl`.
- Produces: `MonitorSound` unchanged shape; `out.limiterFailed` readable by the mixer.

- [ ] **Step 1: Write the failing tests** in `model.test.ts`: `outputGain returns 4 for a deck at 400% and master 100`; `outputGain returns 1.6 for a deck at 200% and master 80`; `outputGain with settings not loaded (null) and deck at 300 returns 3`.
- [ ] **Step 2: Run** `npx vitest run src/renderer/src/model.test.ts`. Expected: FAIL only if `effectiveGain` was not changed in Task 1 (otherwise PASS immediately; keep the tests, they pin the contract).
- [ ] **Step 3: Implement.** In both files `import limiterModuleUrl from './limiter.worklet.ts?worker&url'` and pass `limiterModuleUrl` in the `OutputAudio` options (OutputView next to `tapModuleUrl`/`pcmModuleUrl`, monitor next to `pcmModuleUrl`). Update the `outputGain` doc comment to say 0-4.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: PASS. Then `npm run test:e2e:media` (needs ffmpeg; skips otherwise) to confirm sound still plays through the new graph.
- [ ] **Step 5: Commit** `feat(audio): load the limiter in output and operator windows`.

---

### Task 6: PowerPoint sound route to the renderer

**Files:**
- Modify: `src/shared/ipc.ts` (`Invoke` ~line 92, `Broadcast` ~line 142, `Invoke` types ~line 377, broadcast types ~line 419, `Api` ~line 577)
- Modify: `src/main/slideshow/audio-pipe.ts` (`SlideSoundOptions` ~line 253, `engineAudio` ~line 285)
- Modify: `src/main/index.ts` (SlideSound construction ~line 1607, handler near line 1431)
- Modify: `src/preload/index.ts` (near lines 137-138)
- Modify: `src/shared/audio-levels.ts` (one helper)
- Test: `src/main/slideshow/audio-pipe.test.ts` (`describe('SlideSound')` ~line 272), `src/shared/audio-levels.test.ts`

**Interfaces:**
- Produces:
  - `export type AudioRouteMode = 'pipe' | 'fallback' | 'device' | 'monitor' | 'none'` in `src/shared/audio-levels.ts` (the existing `EngineAudio.mode` in `audio-pipe.ts` reuses it).
  - `export function boostBlocked(mode: AudioRouteMode): boolean` (true for `'fallback'` and `'device'`).
  - Channels `slideshow:audioRoute`: Invoke `{ args: []; result: AudioRouteMode }` and Broadcast `AudioRouteMode`; `Api.slideshowAudioRoute(): Promise<AudioRouteMode>` and `Api.onSlideshowAudioRoute(cb: (m: AudioRouteMode) => void): () => void`.
  - `SlideSoundOptions.onRoute: (mode: AudioRouteMode) => void`, called from `engineAudio` whenever the mode changes.

- [ ] **Step 1: Write the failing tests.** `boostBlocked`: `'fallback' -> true`, `'device' -> true`, `'pipe' -> false`, `'monitor' -> false`, `'none' -> false`. `SlideSound`: `engineAudio({ mode: 'fallback', ... })` calls `onRoute('fallback')` once; a second identical call does not call it again; `engineAudio({ mode: 'pipe', ... })` then calls `onRoute('pipe')`. (Extend the existing options factory in that test file with `onRoute: vi.fn()`.)
- [ ] **Step 2: Run** `npx vitest run src/shared/audio-levels.test.ts src/main/slideshow/audio-pipe.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** ipc first (names above, following the `slideshowNote` pattern at lines 92/142/377/419/577), then `SlideSound.engineAudio` (remember last mode, call `onRoute` on change), then main (`let audioRoute: AudioRouteMode = 'none'`; `onRoute` stores it and `broadcast(Broadcast.slideshowAudioRoute, m)`; `appHandle(Invoke.slideshowAudioRoute, () => audioRoute)` beside `slideshowNote`), then preload (`slideshowAudioRoute: () => invoke(...)`, `onSlideshowAudioRoute: (cb) => subscribe(...)`). Reuse `appHandle`/`frameSenderAllowed` as the neighbours do.
- [ ] **Step 4: Run** the same tests plus `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(audio): tell the renderer which sound route PowerPoint uses`.

---

### Task 7: Deck volume slider to 400%

**Files:**
- Modify: `src/renderer/src/components/VolumeSlider.tsx` (hardcoded `max={100}`)
- Modify: `src/renderer/src/components/DeckSound.tsx` (`DeckSoundFields`, the `VolumeSlider` use ~line 107)
- Check: `src/renderer/src/components/DeckSettings.tsx` and `AudioSection.tsx` (master slider keeps the default max)
- Test: `e2e/settings.mjs` (extend; see Task 10 for the shared e2e step)

**Interfaces:**
- Produces: `VolumeSlider` prop `max?: number` (default 100); the doc comment "Integer 0-100" becomes "0-max". `DeckSoundFields` passes `max={DECK_VOLUME_MAX}`; the master slider in `AudioSection` is unchanged.

UI task: the implementer loads the `impeccable` skill and follows `DESIGN.md`; dark palette untouched.

- [ ] **Step 1: Write the failing e2e check** (no unit seam here; the contract is covered by Task 1): in `e2e/settings.mjs`, open Deck settings for a deck, assert `getByTestId('deck-volume')` has attribute `max="400"`, fill `400`, wait 400 ms, assert the saved deck (`window.api.getDecks(eventId)` result for that deck) has `audio.volume === 400`, and that the Settings master slider (`AudioSection`) still has `max="100"`.
- [ ] **Step 2: Run** `npx electron-vite build && node e2e/settings.mjs`. Expected: FAIL on the max assertion.
- [ ] **Step 3: Implement** the `max` prop (`<input max={max}>`, `--p` computed as `value / max * 100`%, the detent for 100% is Task 9's fader, not this slider).
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat(audio): deck volume slider goes to 400%`.

---

### Task 8: Zone meter component

**Files:**
- Create: `src/renderer/src/components/ZoneMeter.tsx`
- Modify: `src/renderer/src/styles/app.css` (add zone tokens and `.zmeter*` rules beside `.ameter` ~line 4732; do not edit palette variables)
- Test: covered by the helpers in Task 2 and by e2e in Task 10

**Interfaces:**
- Consumes: `OutputAudio.levels()` (Task 4), helpers from Task 2.
- Produces: `ZoneMeter({ out, muted, active, resetKey, size }: { out: OutputAudio; muted: boolean; active: boolean; resetKey: string | null; size: 'large' | 'small' }): JSX.Element`.
  - `active=false` stops the 25 Hz interval (tab hidden) and shows an empty meter; the strip off air passes `active=false`.
  - `resetKey` is the on-air deck id; when it changes the CLIP latch clears.
  - Renders: bar (RMS, zone-coloured by `zoneOf`), thin peak-hold line, peak number via `formatDb`, the scale labels 0, -12, -20 (target line), -28, -60 (large only), a CLIP button (`data-testid="mixer-clip"`, `data-lit`, `aria-pressed`, tooltip exactly "Sound too loud: the limiter is holding it. Lower this deck.", click clears), and state text ("Muted", "No sound") as in `AudioMeter`.
  - Test hooks: root `data-testid="zone-meter"` with `data-zone`, `data-peak-db` and `data-clip` attributes written on each tick.
  - All writes are direct DOM writes in one `setInterval(…, 40)`; the clip latch lives in a ref and in the `data-clip` attribute, never in React state per tick.

UI task: the implementer loads the `impeccable` skill, reads `DESIGN.md` and `PRODUCT.md`, and builds zone colours as new tokens that keep contrast on the pinned dark panel (do not retune `--bg`, `--panel`, `--raised`, `--text`). Text states, not colour alone.

- [ ] **Step 1: Write the e2e probe first** in the new `e2e/mixer.mjs` skeleton (Task 10 completes it): launch like `e2e/media.mjs` (linuxArgs, `PPT_SHARE_USER_DATA`, `PPT_SKIP_HOME`, `PPT_SKIP_TOUR`, `PPT_ENGINE_FAKE=1`), open the Audio tab, expect `zone-meter` to exist with `data-zone="noise"` and text "No sound". Run `node e2e/mixer.mjs`. Expected: FAIL (no tab yet).
- [ ] **Step 2: Implement** the component with the exact behaviours above.
- [ ] **Step 3: Run** `npm run typecheck && npm run lint` (no new errors). Expected: clean.
- [ ] **Step 4: Commit** `feat(audio): dBFS zone meter`.

---

### Task 9: AudioMixer component

**Files:**
- Create: `src/renderer/src/components/AudioMixer.tsx`, `src/renderer/src/components/MixerFader.tsx`, `src/renderer/src/mixer-model.ts`
- Modify: `src/renderer/src/styles/app.css`
- Test: `src/renderer/src/mixer-model.test.ts`

**Interfaces:**
- Consumes: `ZoneMeter` (Task 8), `DeckSoundFields`'s save pattern (`useDebouncedSave`, 150 ms), `boostBlocked` (Task 6), `formatDeckDb` (Task 2).
- Produces:
  - `mixer-model.ts` (pure): `export interface StripModel { deckId: string; name: string; volume: number; muted: boolean; onAir: boolean; hasSound: boolean; boostBlocked: boolean }` and `buildStrips(decks: DeckMeta[], shownDeckId: string | null, audioRoute: AudioRouteMode): StripModel[]`; `faderStep(value: number, key: 'ArrowUp'|'ArrowDown'|'PageUp'|'PageDown', max: number): number`; `resetVolume(): 100`.
  - `AudioMixer(props: { decks: DeckMeta[]; shownDeckId: string | null; audio: AudioSettings | null; muted: boolean | null; monitor: boolean | null; sound: MonitorSound; audioRoute: AudioRouteMode; active: boolean; onDeckAudio(deckId: string, a: DeckAudio): void; onMasterVolume(v: number): void; onToggleMute(): void; onToggleMonitor(): void; onOpenDeckSettings(deckId: string): void }): JSX.Element`.
  - `MixerFader({ id, label, value, max, detent?, onChange, onReset?, testId }): JSX.Element`: a vertical slider (an `<input type=range>` rotated by CSS or a vertical-orient slider; keyboard step 1, PageUp/PageDown 10 come for free from the native range), shows `%` and dB text, a visible detent mark at 100% when `detent` is set, double-click calls `onReset`.

UI task: the implementer loads the `impeccable` skill and follows `DESIGN.md`. Root element carries `data-no-shortcuts` and `data-testid="audio-mixer"`.

- [ ] **Step 1: Write the failing tests** in `mixer-model.test.ts`:
  - `buildStrips keeps library order and marks only the on-air deck`: three decks, `shownDeckId` equal to the second gives `onAir` `[false, true, false]`.
  - `no strip is on air when the shown deck is not in the event`: `shownDeckId = 'other'` gives all false; `null` too.
  - `a deck with an older save and no audio field gets volume 100, muted false` (via `sanitizeDeckAudio`).
  - `hasSound` is true for `playback === 'native'`, video decks and web decks, false for images-only and PDF decks (use the same predicate fields `DeckMeta` already has; read `src/shared/types.ts` for the video/web flags).
  - `boostBlocked is true only for a native deck while the route is fallback or device`: native + `'fallback'` true; native + `'pipe'` false; native + `'monitor'` false; non-native + `'fallback'` false.
  - `faderStep`: `(100,'ArrowUp',400) = 101`, `(100,'PageUp',400) = 110`, `(395,'PageUp',400) = 400`, `(3,'PageDown',400) = 0`.
  - `empty deck list gives an empty strip list`.
- [ ] **Step 2: Run** `npx vitest run src/renderer/src/mixer-model.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** `mixer-model.ts`, then the components.
  - Layout per the spec sketch: Master strip fixed at left (fader 0-100 bound to `audio.masterVolume` through `onMasterVolume`, large `ZoneMeter` with `resetKey={shownDeckId}`, Mute and Monitor buttons reusing the transport bar's icons and `aria-pressed`, same state via the passed callbacks), deck strips in a sideways-scrolling row (`overflow-x: auto`, fixed strip width).
  - Deck strip: name truncated with `title`, "ON AIR" tag (text, uses the existing Tag style), fader 0-400 with detent at 100 and double-click reset, `[M]` button (`aria-pressed`), a gear button calling `onOpenDeckSettings`, small `ZoneMeter` with `active` only on the on-air strip, dimmed when `!hasSound`, and the exact fallback note text (`data-testid="mixer-boost-note"`) when `boostBlocked`.
  - Fader and mute changes save through `onDeckAudio` using one `useDebouncedSave` per strip component (flush on unmount, same as `DeckSoundFields`); the strip shows local state first, so it feels live.
  - When `sound.out.limiterFailed`, show one line in the mixer header: "Limiter unavailable: volume is capped at 100%." (`data-testid="mixer-limiter-note"`).
  - Props only; no import from `NextPanel`.
- [ ] **Step 4: Run** `npx vitest run src/renderer/src/mixer-model.test.ts && npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat(audio): Audio Mixer component`.

---

### Task 10: Mount as the Audio tab, e2e, docs

**Files:**
- Modify: `src/renderer/src/panel-sections.ts` (`PanelTab` line 4, `loadPanelTab` line 39)
- Modify: `src/renderer/src/components/NextPanel.tsx` (`TABS` line 16, a third `tabpanel` after the controls pane ~line 262)
- Modify: `src/renderer/src/App.tsx` (state near 157 and 1175, `<NextPanel>` at 1429, `setDeckAudio` at 893, the Mute/Monitor handlers it already passes to `TransportBar`)
- Create: `e2e/mixer.mjs`
- Modify: `package.json` (scripts line ~38-39), `CHANGELOG.md` (`## [Unreleased]`), `docs/test-checklist.md` (new section before `## Selesai`, line 406)
- Test: `src/renderer/src/panel-sections.test.ts`

**Interfaces:**
- Consumes: `AudioMixer` props (Task 9), `api.onSlideshowAudioRoute` / `slideshowAudioRoute` (Task 6).
- Produces: `PanelTab = 'controls' | 'info' | 'audio'`; `NextPanel` gets one new prop `audio: React.ReactNode` (the mounted mixer; NextPanel has no other coupling to it); script `test:e2e:mixer` (`electron-vite build && node e2e/mixer.mjs`) and `mixer.mjs` added to `test:e2e:all`.

UI task: the implementer loads the `impeccable` skill and follows `DESIGN.md`.

- [ ] **Step 1: Write the failing tests.** `panel-sections.test.ts`: `loadPanelTab returns 'audio' when saved`, `an unknown saved tab still falls back to 'controls'`. Complete `e2e/mixer.mjs` (helpers `check`, `linuxArgs`, env as `media.mjs`; import `fixtures/video-deck` twice plus `fixtures/sample-4x3.pdf` through `window.api.importDecks` as `smoke.mjs` does at line ~368/1681) asserting:
  - the "Audio" tab exists, selecting it shows `audio-mixer` with one strip per deck in library order, plus the Master strip, and `audio-mixer` has `data-no-shortcuts`;
  - setting a deck fader to 250 (keyboard: focus, then `End`/arrows or `fill`) and waiting 400 ms saves `audio.volume === 250` (read via `window.api.getDecks`), its readout shows `250%` and `+8 dB`, and the Deck settings slider for that deck shows 250;
  - double-click on the fader resets it to 100; pressing PageUp in the fader does not step the deck (no `data-no-shortcuts` leak: Program position unchanged);
  - Master fader to 60 saves `masterVolume === 60` (read via `window.api.getSettings()` or the existing settings getter); Master fader max is 100;
  - mute toggle on a strip saves `muted === true`; transport-bar Mute and the mixer Master Mute share state;
  - taking a deck on air lights `ON AIR` on that strip only, taking another moves it, and the `zone-meter` in the Master strip leaves `data-zone="noise"` while the video plays at 100% and reports `data-clip="false"`;
  - a deck at 400% playing the video fixture makes `data-clip="true"` appear and stay lit until clicked, and clicking `mixer-clip` clears it; changing the on-air deck clears it; check through the HDMI output window (`inOutput`) that no `AudioContext` error was logged;
  - with `PPT_ENGINE_FAKE=1` a native deck shows no `mixer-boost-note` (route is not fallback/device).
- [ ] **Step 2: Run** `npx electron-vite build && node e2e/mixer.mjs` and `npx vitest run src/renderer/src/panel-sections.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Add `'audio'` to `PanelTab` and `loadPanelTab`; `TABS` gets `{ id: 'audio', label: 'Audio' }` (keyboard arrow cycling uses `TABS`, so it works); a third pane `id="ppane-audio"`, `role="tabpanel"`, `aria-labelledby="ptab-audio"`, `hidden={tab !== 'audio'}` rendering `{audio}`. In `App.tsx`: state `audioRoute` loaded and subscribed like `slideNote` (lines 1175-1189); build `<AudioMixer ... active={panelTab === 'audio'} shownDeckId={program.shown?.deckId ?? null} onDeckAudio={setDeckAudio} onMasterVolume={(v) => api.patchAudio({ masterVolume: v })} onOpenDeckSettings={...select the deck and switch to the Controls tab} />` and pass it as `audio`. Reuse the existing mute/monitor handlers given to `TransportBar` (read how `muted`/`monitor` are passed in `App.tsx`); do not add new settings state. Also fold the Settings-slider echo: when `api.onAudioSettings` fires the Master fader follows (it reads `audio` from props).
- [ ] **Step 4: Add docs and script.** `package.json`: add `test:e2e:mixer`, append `&& node e2e/mixer.mjs` to `test:e2e:all`. `CHANGELOG.md` under `## [Unreleased]`: `### Added` with two bullets (Audio Mixer tab with per-deck faders up to 400%, Master strip, dBFS zone meter with peak and CLIP light; always-on limiter so output never passes -1 dBFS) and, under a `### Changed` bullet, deck volume range 0-400%. `docs/test-checklist.md`: new section `## Audio Mixer and limiter (Windows)` marked **UNVERIFIED on real hardware**, with lines for: PowerPoint deck on the pipe route at 250% is louder than at 100% and the Master meter moves; PowerPoint in fallback mode (pipe unavailable) shows "Boost above 100% does not apply to this deck right now." on its strip and its level stops at 100%; PowerPoint that was already open (device mode) shows the same note; web deck (WebView2) and video decks boost to 400% and the limiter keeps HDMI and an OMT/NDI receiver free of clipping; a quiet video at 400% reaches the -20 dBFS target line; CLIP lights when too loud and clears on click and when the deck changes; Master fader, Settings slider, Mute and Monitor stay in sync; the global clicker (PageUp/PageDown while Bridgecast is in the background) does not steal keys while a fader has focus in the foreground; limiter adds no audible lip-sync delay on video.
- [ ] **Step 5: Run** `npx electron-vite build && node e2e/mixer.mjs`, `npm test`, `npm run typecheck`, `npm run lint`. Expected: all PASS, lint still at the 8 known errors. Also run `npm run test:e2e` and `npm run test:e2e:settings` to catch tab regressions.
- [ ] **Step 6: Commit** `feat(audio): Audio tab with the mixer, e2e and docs`.

---

## Self-review notes

- Spec coverage: goals (400%, mixer, zones, limiter) are Tasks 1-4, 8-10; limiter graph order and failure fallback Task 4; clamps in `sanitizeVolume`, `effectiveGain`, `fallbackVolume`, `elementVolume` Tasks 1 and 4; route mode IPC Task 6; `VolumeSlider` max Task 7; `data-no-shortcuts` and keyboard Tasks 9-10; Windows-only checklist and changelog Task 10; transport bar meter and buttons stay (Tasks 4, 10 touch neither; the transport meter reads `signal()` post-limiter automatically).
- Spec points not mapped or changed: (1) the spec says `levels()` returns `{ rms, peak }`; the plan adds `prePeak` and `reduction` because the CLIP light needs the pre-limiter peak. (2) The spec's "limiter reports gain reduction" has no UI use in this plan beyond `levels().reduction`; no gain-reduction readout is built (not requested). (3) Meter for web-deck sound: web decks go through the graph via `attachStream`, so they boost; no note needed.
- Global-clicker conflict check (spec line 111) is a manual checklist line, not an automated test, because the global shortcut is claimed in main only while no Bridgecast window is focused; a focused fader means a focused window, so the conflict should not arise.
