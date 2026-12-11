# Subsystem: audio

Sound of the Program on every output, with per-deck levels, a master level, routing and
an always-on limiter.

## Levels

| Value         | Range   | Where                                                           |
| ------------- | ------- | --------------------------------------------------------------- |
| Deck volume   | 0–400   | Deck menu → Sound…, Audio mixer, transport bar (live deck only) |
| Deck mute     | boolean | Same places                                                     |
| Master volume | 0–100   | Sound chip popover, mixer Master strip                          |
| Mute all      | boolean | Sound chip popover, mixer Master strip, transport bar           |

A boost above 100% can distort loud parts (a hint says so); the limiter protects the
output from clipping but does not undo distortion. Older builds clipped a saved deck
level above 100 down to 100.

Gain math is in `src/shared/audio-levels.ts`:

```ts
effectiveGain(deck, master) =
  deck.muted || master.muted ? 0 : (deck.volume / 100) * (master.masterVolume / 100)
```

## Signal chain

```
video slide / web page / media deck ─┐
PowerPoint PCM (pipe or socket) ─────┼─▶ gain (deck × master) ─▶ limiter worklet ─▶ device
LibreOffice sink ────────────────────┘        (OutputAudio)       (-1 dBFS ceiling)
                                                                       │
                                                                       ├─▶ HDMI window
                                                                       ├─▶ network output (OMT/NDI)
                                                                       └─▶ operator Monitor (optional)
```

- `src/renderer/src/output-audio.ts` builds the Web Audio graph and the limiter
  (`limiter.worklet.ts`, math in `src/shared/limiter.ts`).
- `src/renderer/src/audio.ts` sets up devices and picks the output sink.
- Native sound arrives as PCM blocks over a MessagePort: `audio-pipe.ts` (Windows pipe,
  macOS socket) or the PulseAudio sink (Linux); the renderer plays it through
  `pcm-source.worklet.ts` and a ring buffer (`pcm-ring.ts`).
- Web page sound comes from the captured stream.

## Routing

`AudioSettings.route` (`AudioRoute` in `src/shared/omt.ts`):

| Route   | Where the sound goes                                   |
| ------- | ------------------------------------------------------ |
| `local` | This PC's chosen output device (default)               |
| `omt`   | The network outputs (OMT and/or NDI); labelled Network |
| `both`  | Both                                                   |

**One-window rule:** exactly one window plays sound on this PC: the HDMI output window
while it shows, otherwise the network output window while a network target runs. Routing
to the network silences this PC. The operator **Monitor** is the explicit exception: it
plays on its own device (or the output device when that one is not connected) and the
audience never hears it.

## Native sound caveats

`AudioRouteMode` (`pipe`, `fallback`, `device`, `monitor`, `none`) says how a native
deck's sound reaches the outputs. When the app cannot put it through Web Audio
(`fallback`, `device`), deck volume above 100% does not apply and the UI says so.

Known gaps:

- macOS: PowerPoint also plays its own sound on the default output; volume, mute, Black
  and KV do not reach that copy.
- Linux: video inside a slide plays its sound but not its picture.
- Windows device lists, unplug and default-follow behavior are unverified.

## Operator UI

- **Transport bar**: output level meter, level of the deck on air (never the selected one, saved to
  that deck), Monitor toggle and output mute.
- **Audio mixer** (Audio panel): one fader per deck, a Master strip (fader, Mute,
  Monitor) and a dBFS zone meter with a held peak and a CLIP light. CLIP latches when the
  sound is too loud and clears on click or when the deck on air changes.
- **Volume controls**: wheel over a slider or number (5 per notch, 1 with Shift), or type
  a percentage in the number field (Enter/blur applies, Escape restores). Ctrl+wheel
  stays Program zoom.
- **Sound chip popover**: output device, Monitor device, Sound to, Master volume, Mute all.
- **Settings → Sound**: output device, Monitor device, Sound to.

## Devices

- Default label per platform: "Default (Windows)" on Windows, "Default (system)" on
  Linux/macOS.
- The private LibreOffice sink `pptshare_lo` is never listed.
- If the saved Monitor device is not connected, Monitor plays on the output device.

## Tests

- Unit: `src/shared/audio-levels.test.ts`, `audio-meter.test.ts`, `limiter.test.ts`,
  `src/renderer/src/output-audio.test.ts`, `audio.test.ts`, `mixer-model.test.ts`,
  `pcm-ring.test.ts`, `components/volume.test.ts`, `volume-input.test.ts`,
  `src/main/slideshow/audio-pipe.test.ts`, `src/main/omt/audio-port.test.ts`.
- E2E: `npm run test:e2e:mixer`; `network.mjs` covers the network audio path with fakes.
- By hand: [`test-checklist.md`](../test-checklist.md) (sound devices on Windows).
