# Audio Mixer: per-deck boost and a Program meter with dBFS zones

Status: design approved in brainstorming on 2026-11-28. The layout system that hosts this panel is a separate spec: `2026-11-28-dockable-layout-design.md`.

## Why

At events a single source is often recorded too quietly, for example one video among decks that play at a normal level. Today the operator cannot fix this. Volume stops at 100% (deck x master, gain 0–1), and the only level indicator is a thin RMS bar in the transport bar. It shows no peak, no dBFS scale and no warning before clipping. The operator needs two things:

1. Boost one quiet deck above 100%. The user accepts some loss of quality.
2. See whether the level is in the right zone (target around −20 dBFS) and whether it clips.

## Goals

- Deck volume goes from 0–100% to **0–400%** (+12 dB) and is saved per deck, as today.
- An **Audio Mixer** panel in the vMix style: a Master strip on the left and one vertical channel strip per deck in the current event.
- A Program meter with dBFS zones taken from the reference image the user supplied:
  - above 0 dBFS: clipping (red)
  - −12 to 0: safety margin (orange)
  - −28 to −12: target zone (yellow), with a marked line at −20
  - −60 to −28: too low (green)
  - below −60: noise (grey)
- A **limiter that is always on** at the end of the sound path, so no output (HDMI, local device, OMT/NDI tap) goes past 0 dBFS.

## Non-goals

- Solo, buses (vMix M/A/B), balance/pan and the info button. Bridgecast has one output path and plays one deck at a time.
- A master boost. Master stays 0–100%.
- A per-deck EQ or compressor settings.
- Meters for decks that are not on air (they make no sound).

## Anti-goals (a failure even if it works)

- Boost that clips audibly on the output. The limiter must catch it.
- A meter whose zones or numbers are wrong. The operator trusts it during a live event.
- A control that silently does nothing. A PowerPoint deck in fallback mode (see Constraints) must say that it cannot boost.
- Breaking "never black, never desktop", or any existing sound routing (one window plays sound on this PC, OMT tap, Monitor).

## Today (what the builder starts from)

- `src/shared/audio-levels.ts`: `DeckAudio { volume 0–100, muted }`, `sanitizeVolume` clamps to 0–100, and `effectiveGain(deck, master) = deck/100 * master/100`.
- `src/renderer/src/output-audio.ts`: `OutputAudio` routes all output sound through one `GainNode`. `setGain` clamps to 0–1. An `AnalyserNode` taps after the gain node, and `signal()` returns RMS. The OMT tap and the PowerPoint PCM worklet are in the same graph.
- `src/renderer/src/model.ts` `outputGain(...)` feeds `setGain` in `OutputView.tsx` (output windows) and `use-monitor-sound.ts` (operator window, the meter's source).
- `src/main/slideshow/audio-pipe.ts` `fallbackVolume(...)`: without the pipe, PowerPoint's own Windows audio session volume is set from `effectiveGain`. That session volume has a maximum of 1.
- `src/shared/audio-meter.ts`: `rms`, `meterFill` (floor −60 dB), `meterStep` (fall-off).
- UI: `AudioMeter.tsx` sits in `TransportBar.tsx`. Mute and Monitor buttons are there too. Per-deck volume lives in Deck settings (`DeckSound.tsx`, `VolumeSlider.tsx`).

## Design

### Sound path

`sources -> GainNode (deck x master, 0–4) -> limiter -> destination / OMT tap / analyser`

- `sanitizeVolume` gets a maximum parameter: deck volume 0–400, master volume stays 0–100. Decks saved earlier keep their value. A value above 400 from a hand-edited file is clamped.
- `effectiveGain` returns 0–4. `OutputAudio.setGain` clamps to 0–4.
- **The limiter is an AudioWorklet, not `DynamicsCompressorNode`** (decided after the builder check). Chromium's compressor adds automatic makeup gain and is not a brick wall. Always on, it would change the level of every deck, including plain 100% decks, and could still overshoot. The project already ships worklets (`pcm-source`, `omt-tap`), so this adds no dependency.
  - Sample-peak limiter with a short lookahead (about 5 ms), ceiling −1 dBFS, release about 150 ms. The builder states the final values in a comment.
  - **Transparent below the ceiling**: when no sample in the lookahead window goes past −1 dBFS, the output equals the input exactly (gain 1). A 100% deck at a normal level is unchanged.
  - Acceptance: no output sample is above the ceiling. The DSP core is a plain `.ts` function, unit tested in node with synthetic signals (sine at +12 dB, impulse, silence, a signal below the ceiling that must pass bit-identical).
  - The worklet reports two values to the main thread at the meter rate: the pre-limiter peak and the gain reduction.
  - If the worklet fails to load, the graph falls back to a hard clamp of the gain to 1 (no boost), and the mixer shows a note. Sound must never stop because of the limiter.
- Graph order in every `OutputAudio` (operator window and every output window): `GainNode -> limiter -> { destination, OMT tap, analyser }`. All three connections move after the limiter. The OMT/NDI tap therefore always receives samples within ±1.
- Each window has its own `OutputAudio` with the same gain and the same limiter. The operator window's copy feeds the meter. Because the graphs are identical by construction, the meter shows what the output windows play. This is accepted; no level is sent across windows.
- The analyser reads the post-limiter signal, so the meter shows what the audience hears.
- Clamps that must not be missed:
  - `sanitizeVolume` gets a `max` parameter that **defaults to 100**. Only deck volume passes 400. `masterVolume` (`shared/settings.ts`) keeps 100.
  - `effectiveGain` returns 0–4 and is shared by `outputGain` and `fallbackVolume`. The clamp to 1 lives only in `fallbackVolume` (`audio-pipe.ts`), with a new test.
  - `OutputAudio.elementVolume()` (the fallback path for `<video>` outside the graph) clamps to 1. `HTMLMediaElement.volume` throws above 1.

### Meter

- `OutputAudio` gets a `levels()` call that returns `{ rms, peak }` from one `getFloatTimeDomainData` read. `signal()` stays for the transport bar meter, or is built on `levels()`.
- Pure helpers in `src/shared/audio-meter.ts`, unit tested:
  - linear to dBFS
  - dBFS to the zone (`clip | safety | target | low | noise`), with the thresholds above as named constants
  - peak hold (hold about 1.5 s, then fall)
- The bar shows RMS, a thin line shows the held peak, and a number shows peak dBFS.
- **CLIP light**: latches on when the **pre-limiter** peak reaches 0 dBFS, meaning the sound would have clipped without the limiter and is being squashed. It stays lit until the operator clicks it, or until the on-air deck changes (a stale light from the previous deck would mislead). A short clip is not missed. The light's tooltip says "Sound too loud: the limiter is holding it. Lower this deck."
- Same 25 Hz DOM-write approach as `AudioMeter.tsx` (no React render per tick).
- The meter states its state with text, not colour alone (Muted, No sound). This follows the existing `AudioMeter`.

### Audio Mixer panel

A panel named **Audio Mixer**. In the dockable layout it is one of the panels in View; until that layout ships it can sit in the right panel as a tab (builder's call, see the end).

```
┌ Audio Mixer ─────────────────────────────────────────────┐
│ ┌ Master ─┐ │ ┌ Opening video ┐ ┌ Keynote ──┐ ┌ Sponsor ─┐ │
│ │      ┃▓ │ │ │ ON AIR    ┃▓  │ │        ┃  │ │       ┃  │ │
│ │  ═╪═ ┃▓ │ │ │   ═╪═     ┃▓  │ │  ═╪═   ┃  │ │ ═╪═   ┃  │ │
│ │   │  ┃░ │ │ │    │      ┃░  │ │   │    ┃  │ │  │    ┃  │ │
│ │  80% -8 │ │ │ 250% +8dB     │ │ 100% 0dB  │ │ 400% +12 │ │
│ │ [🔊][🎧]│ │ │ [M]  [⚙]     │ │ [M] [⚙]  │ │ [M] [⚙] │ │
│ └ [CLIP] ─┘ │ └───────────────┘ └───────────┘ └──────────┘ │
└──────────────────────────────────────────────────────────┘
```

- **Master strip** (left, fixed):
  - vertical fader 0–100%
  - the large Program meter with the zone scale (0, −12, −20 target, −28, −60), peak number and CLIP light
  - Mute and Monitor buttons. These are the same state as the transport bar buttons.
  - The fader is a second view of `AudioSettings.masterVolume`, saved through the same path as the Settings slider (`AudioSection.tsx`). The Settings slider stays.
- **Deck strips** (one per deck in the current event, in library order, scrolling sideways when they do not fit):
  - deck name (truncated, full name in a tooltip)
  - vertical fader 0–400% with % and dB. 100% (0 dB) has a detent mark. Double-click resets to 100%.
  - Mute button [M]
  - ⚙ opens that deck's Deck settings
  - **ON AIR** tag on the strip whose deck id equals `state.shown.deckId`. Only that strip's meter moves. It shows the same Program signal. Other strips show an empty meter. When the on-air deck is not in the current event, no strip is lit.
  - A native deck whose PowerPoint sound cannot pass through the graph shows a note: "Boost above 100% does not apply to this deck right now." This covers the route modes `fallback` and `device` (Windows audio session or a device, outside Web Audio). The `pipe` and LibreOffice `monitor` routes go through the graph and do boost. Today the route mode lives in main (`audio-pipe.ts`, `EngineAudio.mode`); the renderer does not get it. Add it to the IPC contract (`ipc.ts` broadcast first, then main, then preload). The note shows on native decks only.
  - Decks with no sound (images-only, PDF) still get a strip, so the list matches the library. The builder may dim them.
- Fader and mute changes save through the existing deck audio IPC (the same path `DeckSound` uses), debounced as today. The Deck settings slider and the strip show the same value.
- Keyboard: faders are sliders (arrow keys step 1%, PageUp/PageDown step 10%). Global shortcuts must not fire while a fader has focus. Today this works through the host panel's `data-no-shortcuts` attribute, not the slider itself: the mixer panel carries `data-no-shortcuts`. `VolumeSlider.tsx` hardcodes `max={100}` and gets a `max` prop. Check that the global clicker (PageUp/PageDown claimed while Bridgecast is in the background) does not conflict while a fader has focus.
- Visual tokens come from `DESIGN.md`. Zone colours are the reference image's hues, adjusted to the dark palette with enough contrast. The dark palette itself is pinned and is not touched.

### What stays

- The transport bar meter, Mute and Monitor stay. The meter moves to the post-limiter signal.
- Deck settings keeps its volume slider. Its range becomes 0–400%.

## Constraints

- Web Audio only; no new dependency.
- Tests run in node without jsdom. Logic goes in plain `.ts` modules (gain clamp, dB/zone/peak-hold helpers, sanitize). The mixer UI is covered by an e2e check.
- Windows is the shipping platform. The PowerPoint pipe path and the fallback path are Windows-only and get lines in `docs/test-checklist.md`.

## Approaches considered

1. **Boost per deck, limiter on the master stage** (picked by the user). It fixes the one quiet source without making the other decks loud.
2. Master-only boost. Simplest, but every deck gets louder, including those already at the right level.
3. Automatic loudness normalisation per deck (analyse on import). Rejected for now: more work, and the operator wants direct control during the event.

Mixer look: the user picked the vMix audio mixer style (vertical channel strips) over a list of horizontal sliders.

## Left to the builder

- Exact limiter values, peak-hold time and meter colours (within the rules above).
- Whether the mixer ships first as a right-panel tab or waits for the dockable layout. Recommendation: ship it as a tab first, so the audio work is not blocked on the layout work.
- Strip width and scroll behaviour.
