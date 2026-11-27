# Live Sound Controls Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Let the operator mute and set the level of the deck on air straight from the transport bar, boost a deck up to 200%, and send Monitor to its own audio device, on Windows and Linux.

**Architecture:** The deck volume limit rises to 200 in `shared/audio-levels.ts`. The output `GainNode` (`OutputAudio`) accepts gain up to 2, but fallback element volume stays capped at 1. A new `LiveDeckSound` control in `TransportBar` targets `program.shown` and saves through the existing `setDeckAudio` IPC, with the on-air event id. `AudioSettings` gets `monitorDeviceId`. `use-monitor-sound` picks its sink with a new pure `monitorSinkId`.

**Tech Stack:** Electron, React, TypeScript, Web Audio (`GainNode`, `setSinkId`), Vitest (node env, no jsdom), Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-11-27-live-sound-controls-design.md`. Read it first; it is in Indonesian, and the UI copy is English.

## Global Constraints

- Deck volume: integer 0–200 (`DECK_VOLUME_MAX = 200`). Master volume stays 0–100.
- `OutputAudio` gain: clamp `[0, 2]` (`MAX_GAIN = 2`). Fallback `element.volume` is always ≤ 1.
- Gain formula unchanged: `effectiveGain` = deck/100 × master/100, 0 when either is muted.
- The PowerPoint fallback volume (`audio-pipe.ts` `fallbackVolume` → `engine.setVolume`) stays clamped to 0..1. Do not change it.
- The transport control targets `program.shown` (the deck on air), never the deck the operator has selected. It saves to `program.airEvent`. Mute is saved to the deck (`deck.audio.muted`).
- Copy (exact):
  - Boost hint: `Above 100% boosts the sound and can distort loud parts.`
  - No deck: `No deck on air`.
  - Mute button aria-label: `Mute this deck on air`.
  - Slider aria-label: `Volume of the deck on air`.
  - Title: `Sound of <deck name> (on air)`.
  - Monitor picker label: `Monitor device`. First option: `Same as output device`.
  - Monitor hint: `Where Monitor (headphones button) plays. The audience never hears this device.`
  - Default device option: `Default (Windows)` on Windows, `Default (system)` elsewhere.
- UI tasks load the `impeccable` skill and follow `DESIGN.md` / `PRODUCT.md`. Reuse `VolumeSlider`, `.tbtn`, `AudioDevicePicker`, and the Phosphor icons already imported. Do not touch the dark palette.
- Prettier: no semicolons, single quotes, width 100. Do not add new lint errors (8 known ones exist).
- Commits: `git -c user.name="Gerson Sebastian" -c user.email="sebastiangerson24@gmail.com" commit ...`. Stage only your own files. No Claude attribution.
- Check Context7 docs before using a Web Audio / `setSinkId` / Playwright API you are unsure of.

## Review Focus

1. **The operator changes the volume, then the deck leaves air before the 150 ms debounce fires.** The pending value must save to the deck that was on air, not the next deck. Test: Task 3, `liveDeckTarget` plus a flush keyed on deck id.
2. **The shown deck belongs to another event than the open tab** (the operator browses another event while one is live). The save must go to `airEvent`, and the open tab's deck list must not be reloaded with the wrong event. Test: Task 3 e2e, or a unit test of the `setDeckAudio` eventId argument.
3. **Space or an arrow key pressed while the mute button or slider has focus.** It must not take the next slide or move the slide. Test: Task 3 e2e (focus the slider, press ArrowRight, position unchanged).
4. **The Web Audio fallback with deck 150% and master 100.** `element.volume` must be 1 and nothing throws. Test: Task 1 unit.
5. **The saved Monitor device is unplugged.** Monitor falls back to the output device, and the picker warns. Test: Task 4 unit (`monitorSinkId` with a missing device).

---

### Task 1: Volume limits and gain up to 2

**Files:**
- Modify: `src/shared/audio-levels.ts` (`sanitizeVolume`, `sanitizeDeckAudio`, new `DECK_VOLUME_MAX`)
- Modify: `src/renderer/src/output-audio.ts:350-357` (`setGain`), `elementVolume()`
- Test: `src/shared/audio-levels.test.ts`, `src/renderer/src/output-audio.test.ts`, `src/main/settings.test.ts` (master still ≤ 100)

**Interfaces:**
- Produces:
  - `export const DECK_VOLUME_MAX = 200`
  - `sanitizeVolume(raw: unknown, fallback = 100, max = 100): number`
  - `export const MAX_GAIN = 2` in `output-audio.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// audio-levels.test.ts
it('clamps to the given max', () => {
  expect(sanitizeVolume(150, 100, 200)).toBe(150)
  expect(sanitizeVolume(250, 100, 200)).toBe(200)
  expect(sanitizeVolume(150)).toBe(100)
})
it('a deck may be boosted to 200', () => {
  expect(sanitizeDeckAudio({ volume: 150, muted: false }).volume).toBe(150)
  expect(sanitizeDeckAudio({ volume: 999, muted: false }).volume).toBe(200)
})
it('a boosted deck gives a gain above 1', () => {
  expect(effectiveGain({ volume: 150, muted: false }, { masterVolume: 100, muted: false })).toBe(1.5)
})
// settings.test.ts
it('master volume stays at most 100', () => {
  expect(sanitizeAudio({ masterVolume: 150 }).masterVolume).toBe(100)
})
// output-audio.test.ts: change the existing 'level reports the gain last set…' test so that
// setGain(7) gives level 2 (was 1), and add:
it('boost reaches the gain node but a fallback element stays at volume 1', () => {
  const f = fakeContext()
  const a = new OutputAudio(() => asCtx(f.ctx))
  a.attach(asVideo(fakeVideo()))
  a.setGain(1.5)
  expect(f.gainNode.gain.setTargetAtTime).toHaveBeenCalledWith(1.5, 12.5, 0.015)
  const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined)
  const fb = new OutputAudio(() => { throw new Error('x') })
  const v = fakeVideo()
  fb.attach(asVideo(v))
  fb.setGain(1.5)
  expect(v.volume).toBe(1)
  warn.mockRestore()
})
```

- [ ] **Step 2: Run the tests to make sure they fail**

Run: `npx vitest run src/shared/audio-levels.test.ts src/renderer/src/output-audio.test.ts src/main/settings.test.ts`
Expected: FAIL on the new cases.

- [ ] **Step 3: Implement**

1. `sanitizeVolume` takes a `max` parameter.
2. `sanitizeDeckAudio` passes `DECK_VOLUME_MAX`.
3. `setGain` clamps with `MAX_GAIN`.
4. `elementVolume()` returns `plan.local ? Math.min(1, this.gain) : 0`.
5. Update the doc comments: "integer 0–100" becomes 0–200 for a deck, and "Gain (0–1)" becomes 0–2.
6. Leave `settings.ts` unchanged: its call passes no `max`, so the default 100 applies.

- [ ] **Step 4: Run the tests to make sure they pass**

Run: `npx vitest run src/shared src/renderer/src/output-audio.test.ts src/main/settings.test.ts`
Expected: PASS. Also run `npm test`. Some test may assert a deck volume clamp at 100 (`program.test.ts`, `library` tests). Update it only if it tests the deck limit; master limits stay 100.

- [ ] **Step 5: Commit**

```bash
git add src/shared/audio-levels.ts src/shared/audio-levels.test.ts src/renderer/src/output-audio.ts src/renderer/src/output-audio.test.ts src/main/settings.test.ts
git commit -m "feat(audio): allow deck volume up to 200% (gain up to 2)"
```

---

### Task 2: Boost-aware VolumeSlider and deck "Sound…" popover

**Files:**
- Modify: `src/renderer/src/components/VolumeSlider.tsx`, its CSS (find `.level-range` / `.vol` with Grep under `src/renderer/src`)
- Modify: `src/renderer/src/components/DeckSound.tsx` (`DeckSoundFields`)
- Create: `src/renderer/src/components/volume.ts` and `volume.test.ts`

**Interfaces:**
- Consumes: `DECK_VOLUME_MAX` (Task 1)
- Produces:
  - `VolumeSlider` props: `max?: number` (default 100), `compact?: boolean` (visually hidden label, narrow; used by Task 3), `ariaLabel?: string`
  - `export const BOOST_HINT = 'Above 100% boosts the sound and can distort loud parts.'` in `volume.ts`
  - `export function boosted(volume: number): boolean` (volume > 100)

- [ ] **Step 1: Write the failing test** (`volume.test.ts`): `boosted(100) === false`, `boosted(101) === true`, `BOOST_HINT` equals the exact copy.
- [ ] **Step 2: Run** `npx vitest run src/renderer/src/components/volume.test.ts`. Expected: FAIL (module missing).
- [ ] **Step 3: Implement.** Load the `impeccable` skill first.
  - `VolumeSlider` passes `max` to the range, and `--p` becomes `value / max * 100 %`.
  - When `max > 100`, draw a 100% marker on the track at `100 / max`, for example a `--mark` CSS variable on a pseudo-element.
  - `compact` hides the label visually (use the existing visually-hidden class if there is one) and narrows the field (min ~80 px, number always visible).
  - `DeckSoundFields` uses `max={DECK_VOLUME_MAX}` and shows `<span className="hint">{BOOST_HINT}</span>` while `boosted(audio.volume)`.
- [ ] **Step 4: Run** `npm test` and `npm run typecheck`. Expected: PASS. Then `npm run test:e2e:media` if `media.mjs` touches deck sound (Grep `deck-volume` in `e2e/`); otherwise run `npm run test:e2e`. On Linux headless, prefix with `xvfb-run -a -s '-screen 0 2560x1440x24'`.
- [ ] **Step 5: Commit** `feat(audio): boost marker and hint on the deck volume slider`.

---

### Task 3: Live deck sound in the transport bar

**Files:**
- Create: `src/renderer/src/components/live-deck-sound.ts`, `live-deck-sound.test.ts`, `LiveDeckSound.tsx`
- Modify: `src/renderer/src/components/TransportBar.tsx` (new props, render between `AudioMeter` and the Monitor button)
- Modify: `src/renderer/src/components/Program.tsx:224-236` (pass the props through)
- Modify: `src/renderer/src/App.tsx:892-902` (`setDeckAudio` gets an optional `eventId`) and the `<Program …>` props around line 1398
- Modify: `e2e/smoke.mjs` (or the suite that already takes a deck live with sound; pick the one that has a video deck)
- Modify: `PRODUCT.md` "Deck and master volume" bullet: deck 0–200, transport control, mute saved, and the old-build note that a build before 2026-11-27 cuts deck volume above 100 down to 100 when it saves

**Interfaces:**
- Consumes: `VolumeSlider` `max/compact/ariaLabel`, `BOOST_HINT`, `boosted` (Task 2); `DECK_VOLUME_MAX` (Task 1)
- Produces:
  - ```ts
    export interface LiveDeckTarget { eventId: string; deckId: string; audio: DeckAudio }
    export function liveDeckTarget(s: ProgramState): LiveDeckTarget | null
    ```
    Returns null when `s.shown` is null or `s.airEvent` is null; otherwise `{ eventId: s.airEvent, deckId: s.shown.deckId, audio: s.shown.audio }`.
  - `setDeckAudio(deckId: string, audio: DeckAudio, eventId?: string)` in App. With an `eventId` it saves there. On error it reloads decks only when `eventId === eventRef.current`.
  - `TransportBar` / `Program` new props: `liveSound: LiveDeckTarget | null`, `liveDeckName: string | null`, `onSetLiveSound(t: LiveDeckTarget, audio: DeckAudio): void`.

- [ ] **Step 1: Write the failing test** (`live-deck-sound.test.ts`):

```ts
it('targets the shown deck and the air event, not the selected deck', () => {
  const s = { ...initialState(), deckId: 'B', airEvent: 'E1',
    shown: { deckId: 'A', index: 0, audio: { volume: 140, muted: false } } } as ProgramState
  expect(liveDeckTarget(s)).toEqual({ eventId: 'E1', deckId: 'A', audio: { volume: 140, muted: false } })
})
it('is null with nothing on air or no air event', () => {
  expect(liveDeckTarget(initialState())).toBeNull()
  expect(liveDeckTarget({ ...withShown, airEvent: null })).toBeNull()
})
```

Build `withShown` / the shown slide from the real `ShownSlide` shape in `src/shared/program.ts`, including any required fields. Use the reducer's exported initial state; Grep for its name.

- [ ] **Step 2: Run** `npx vitest run src/renderer/src/components/live-deck-sound.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement `liveDeckTarget`, then `LiveDeckSound.tsx`.** Load `impeccable` first.
  - **Markup:** a wrapper `<div role="group" aria-label="Deck on air sound" data-no-shortcuts data-testid="live-sound">` holds:
    - a `.tbtn icon sound` mute button (`aria-pressed`, aria-label `Mute this deck on air`, `SpeakerSlashIcon` / `SpeakerLowIcon`, `data-testid="live-mute"`);
    - a `VolumeSlider compact max={DECK_VOLUME_MAX} ariaLabel="Volume of the deck on air" testId="live-volume"`.
  - **Title:** the wrapper's `title` is `Sound of <name> (on air)`, or `No deck on air` with both controls disabled when the target is null.
  - **State and save:** keep local state like `DeckSoundFields`, with `useDebouncedSave` at 150 ms. Key the component on `target.deckId` (`<LiveDeckSound key={deckId} …>`). Unmounting flushes, so a pending value saves to the old deck (Review Focus 1). The saved callback captures the target at schedule time.
  - **Hint:** while boosted, show `BOOST_HINT` as the slider's `title`; the transport has no room for a hint line.
  - **App:**
    - `liveSound = liveDeckTarget(program)`.
    - `liveDeckName` is the shown deck's name. Take it from `decks`, or from the existing `farDeck` lookup (`App.tsx:481-495`) when the deck is in another event; if neither has it, use null and the title says `Sound of the deck on air`.
    - `onSetLiveSound = (t, a) => setDeckAudio(t.deckId, a, t.eventId)`.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run lint`. Expected: PASS, no new lint errors.
- [ ] **Step 5: Add e2e** in the chosen suite: take a deck live, then:
  1. Fill `live-volume` with 150. After the save, the deck's saved `audio.volume` is 150 (read it the way the suite already reads deck meta).
  2. Focus `live-volume` and press ArrowRight. The program position is unchanged (Review Focus 3).
  3. Click `live-mute`. It shows `aria-pressed=true` and the deck is saved `muted: true`.
  4. Off air. `live-volume` is disabled.

  Run it (Linux headless: `xvfb-run -a -s '-screen 0 2560x1440x24' npm run test:e2e`). Expected: PASS.
- [ ] **Step 6: Commit** `feat(audio): mute and level of the deck on air in the transport bar` (include `PRODUCT.md`).

---

### Task 4: Separate Monitor device

**Files:**
- Modify: `src/shared/settings.ts` (`AudioSettings.monitorDeviceId`, `DEFAULT_AUDIO`, `sanitizeAudio`, `mergeAudio`)
- Modify: `src/renderer/src/audio.ts` (new `monitorSinkId`), `audio.test.ts`, `src/main/settings.test.ts`
- Modify: `src/renderer/src/use-monitor-sound.ts:45-50`
- Modify: `src/renderer/src/components/AudioDevicePicker.tsx` (props), `SoundSection.tsx`, `AudioSection.tsx`
- Modify: `e2e/settings.mjs`; `PRODUCT.md` "Sound" bullet (Monitor device)

**Interfaces:**
- Produces:
  - `AudioSettings.monitorDeviceId: string | null`, default null, sanitized exactly like `deviceId`, merged in `mergeAudio` with the same rule as `deviceId`.
  - `export function monitorSinkId(audio: { deviceId: string | null; monitorDeviceId: string | null }, auto: boolean, devices: { deviceId: string }[]): string`
    - `auto` gives `pickSink(audio.deviceId, devices).sinkId`.
    - Otherwise, a monitor device present in `devices` gives its id. A missing or null monitor device gives `pickSink(audio.deviceId, devices).sinkId`.
  - `AudioDevicePicker` new props: `label?: string` (default `Audio device`), `defaultLabel?: string` (default from Task 5's `defaultDeviceLabel()` once it exists; until then `Default (Windows)`), `hint?: string`, `missingText?: string`. Keep the current texts as defaults.

- [ ] **Step 1: Write the failing tests**

```ts
// audio.test.ts
const devs = [{ deviceId: 'hdmi' }, { deviceId: 'phones' }]
it('auto plays on the output device', () =>
  expect(monitorSinkId({ deviceId: 'hdmi', monitorDeviceId: 'phones' }, true, devs)).toBe('hdmi'))
it('Monitor plays on its own device', () =>
  expect(monitorSinkId({ deviceId: 'hdmi', monitorDeviceId: 'phones' }, false, devs)).toBe('phones'))
it('Monitor with no device of its own follows the output device', () =>
  expect(monitorSinkId({ deviceId: 'hdmi', monitorDeviceId: null }, false, devs)).toBe('hdmi'))
it('an unplugged Monitor device falls back to the output device', () =>
  expect(monitorSinkId({ deviceId: 'hdmi', monitorDeviceId: 'gone' }, false, devs)).toBe('hdmi'))
// settings.test.ts
it('keeps a monitor device id and clears an empty one', () => {
  expect(sanitizeAudio({ monitorDeviceId: 'x' }).monitorDeviceId).toBe('x')
  expect(sanitizeAudio({ monitorDeviceId: '' }).monitorDeviceId).toBeNull()
  expect(mergeAudio({ ...DEFAULT_AUDIO, monitorDeviceId: 'x' }, { monitorDeviceId: null }).monitorDeviceId).toBeNull()
  expect(mergeAudio({ ...DEFAULT_AUDIO, monitorDeviceId: 'x' }, { muted: true }).monitorDeviceId).toBe('x')
})
```

- [ ] **Step 2: Run** `npx vitest run src/renderer/src/audio.test.ts src/main/settings.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement the settings fields and `monitorSinkId`.** `use-monitor-sound.ts` then computes the sink with `monitorSinkId(audio ?? DEFAULT_AUDIO, known && plan.auto, outputs ?? [])`. `OutputView.tsx` (HDMI) is unchanged.
- [ ] **Step 4: UI** (load `impeccable`).
  - Add a second `AudioDevicePicker` under the output picker in `SoundSection` (testId `settings-monitor-device`) and `AudioSection` (testId `audio-monitor-device`).
  - Pass `label="Monitor device"`, `defaultLabel="Same as output device"`, and the hint from Global Constraints. The missing text is `The saved Monitor device is not connected. Monitor plays on the output device.`
  - Save `{ monitorDeviceId }` through `patchAudio`, the same way as `deviceId`.
  - The Monitor picker must not show the output picker's hint `Sound of video slides plays on the HDMI output only.`; the `hint` prop replaces it.
- [ ] **Step 5: Run** `npm test`, `npm run typecheck`, `npm run lint`, then `npm run test:e2e:settings` (Linux headless with `xvfb-run`). Expected: PASS.
- [ ] **Step 6: Add e2e** in `e2e/settings.mjs`: the Monitor picker exists with first option `Same as output device`. Choosing it saves `monitorDeviceId: null`, which a settings read confirms. Fake devices may be absent; assert only what the existing device test asserts. Run again: PASS.
- [ ] **Step 7: Commit** `feat(audio): separate device for Monitor` (include `PRODUCT.md`).

---

### Task 5: Linux labels and device list, field checklist

**Files:**
- Modify: `src/renderer/src/audio.ts` (`audioOutputs` filter, new `defaultDeviceLabel`), `audio.test.ts`
- Modify: `src/renderer/src/components/AudioDevicePicker.tsx` (use `defaultDeviceLabel(navigator.platform)` as the default `defaultLabel`; the missing text says `…plays on the system default device.` when the platform is not Windows)
- Modify: `docs/test-checklist.md` (new section, in Indonesian like the rest)

**Interfaces:**
- Produces:
  - `export function defaultDeviceLabel(platform: string): string`: `'Default (Windows)'` when `platform.startsWith('Win')`, else `'Default (system)'`.
  - `audioOutputs` also drops entries whose label lower-cased contains `pptshare_lo`.

- [ ] **Step 1: Write the failing tests**

```ts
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
```

- [ ] **Step 2: Run** `npx vitest run src/renderer/src/audio.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Grep `e2e/` and the tests for `Default (Windows)` and update any assertion that runs on Linux.
- [ ] **Step 4: Run** `npm test`, `npm run typecheck`, `npm run test:e2e:settings` (Linux headless with `xvfb-run`). Expected: PASS.
- [ ] **Step 5: Checklist.** Add a section `Kontrol suara live` to `docs/test-checklist.md` with checks for Windows and Linux:
  - The transport slider changes the sound of a video on air with no click or replay.
  - 150% is clearly louder, and 200% distortion is acceptable on a loud clip.
  - Mute on the transport silences only that deck and is still muted after taking it again.
  - Monitor plays on headphones while HDMI plays on the speakers; unplugging the headphones moves Monitor to the output device.
  - Linux: the picker says `Default (system)`, `pptshare_lo` is not listed, and a LibreOffice native deck follows the boost and mute.
  - Native PowerPoint without the PCM pipe stays at most 100%.
- [ ] **Step 6: Commit** `feat(audio): Linux device labels; field checks for live sound`.
