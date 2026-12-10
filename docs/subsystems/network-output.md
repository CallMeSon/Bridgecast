# Subsystem: network output (OMT and NDI)

Sends the same Program picture and sound over the LAN, so vMix, OBS or NDI Monitor can
take it as a source, with or without HDMI.

## Pieces

| Module                                          | Responsibility                                                                          |
| ----------------------------------------------- | --------------------------------------------------------------------------------------- |
| `src/main/net-output.ts`                        | `NetOutput`: the offscreen window, its paint stream, wiring the worker                  |
| `src/main/omt/output.ts`                        | `NetController`: shared lifecycle of OMT and NDI targets (start, restart, stop, status) |
| `src/main/omt/sender.ts`                        | OMT sender over the native binding                                                      |
| `src/main/omt/binding.ts`                       | koffi bindings to `libomt` and `libvmx`                                                 |
| `src/main/ndi/binding.ts`, `runtime.ts`         | koffi bindings to the NDI runtime, finding/loading it                                   |
| `src/main/net/sender-binding.ts`                | The common sender interface                                                             |
| `src/main/net/fake-binding.ts`                  | Recording fake used by tests                                                            |
| `src/main/omt/worker.ts`                        | Worker thread that owns the native senders and pushes frames/audio                      |
| `src/main/omt/frame-clock.ts`                   | Frame pacing for the offscreen renderer                                                 |
| `src/main/omt/audio-port.ts`                    | MessagePort audio feed into the worker                                                  |
| `src/main/omt/lib-dir.ts`                       | Where the native libraries live                                                         |
| `src/shared/omt.ts`                             | Settings/status types, sanitizers, `audioPlan`, `networkRunning`                        |
| `src/renderer/src/OutputView.tsx`               | `#/output?role=omt`: renders Program offscreen                                          |
| `src/renderer/src/omt.ts`, `omt-tap.worklet.ts` | Sound tap that feeds the network sender                                                 |

## How a frame travels

```
ProgramState ──▶ offscreen window (#/output?role=omt, canvas size, fps)
                     │ paint event (BGRA bitmap)
                     ▼
                worker thread  ──▶ libomt (OMT)  ──▶ vMix / OBS / Resolume
                     └──────────▶ NDI runtime ──▶ vMix / OBS / NDI Monitor
```

- The window is hidden, `offscreen: true`, `backgroundThrottling: false`, at exactly the
  canvas size, with no input, navigation or pop-ups.
- OMT and NDI share this one renderer and one frame clock. The picture size is the canvas
  size; the frame rate setting applies to both.
- `sendContentOnly` (default on) crops to the slide rectangle for a Fit deck
  (`contentRect` in `src/shared/canvas.ts`); off sends the whole canvas.
- The OMT source name is shown to receivers as `HOSTNAME (NAME)`.

## Settings

| Setting           | Where                                      | Notes                                                  |
| ----------------- | ------------------------------------------ | ------------------------------------------------------ |
| OMT on/off        | Header OMT chip popover                    | Starts/stops the OMT target                            |
| NDI on/off        | Header NDI chip popover                    | Independent of OMT                                     |
| Frame rate 30/60  | OMT/NDI popovers ("Shared by OMT and NDI") | Stored as `omt.fps`; changing it restarts both senders |
| Source name       | OMT popover                                | `HOSTNAME (NAME)`                                      |
| Send content only | OMT/NDI popovers                           | `network:setContentOnly`                               |

Changing the canvas, frame rate or name restarts the sender, so receivers may lose the
picture for a moment.

## Sound

- The sound route is a setting: **Local device**, **Network** or **Both** (the labels in
  the OMT/NDI popovers and the Sound chip popover).
- The output window captures Program sound through Web Audio, applies deck × master gain
  and the always-on limiter, taps it with `omt-tap.worklet.ts`, and hands a `MessagePort`
  to the worker (`omt:audio-port`).
- **Exactly one window plays sound on this PC**: the HDMI window while it shows,
  otherwise the network output window while a network target runs. Routing to Network
  silences this PC; Both keeps it local too. The operator Monitor is the explicit
  exception.

## Native libraries

- **OMT:** `libomt` and `libvmx` are not committed. `src/main/omt/binding.ts` loads `libvmx`
  before `libomt`: without that, Windows sends no video. Put them in `resources/omt/win` or
  `resources/omt/linux` before packaging; in dev point `PPT_LIBOMT_DIR` at the folder.
  Without them OMT reports "OMT could not start: its library is missing" and HDMI keeps
  working. See [`README.md`](../../README.md) for build instructions.
- **NDI:** the NDI Runtime is never bundled. The Windows installer downloads it from
  ndi.video when missing (signature check and fallback unverified); on other platforms
  install it yourself. Without it NDI reports that the runtime is not installed.

## Status and errors

`omt:status` / `ndi:status` (and the matching getters) report each target's state to the
UI: running, not running, warning (for example the output's sound tap failed) or error
with a user-facing message. Status is broadcast, so every window shows the same state.

## Tests

`npm run test:e2e:network` runs both protocols with recording fakes in place of the
native libraries (`PPT_OMT_FAKE=1`, `PPT_NDI_FAKE=1`, `PPT_NDI_FAKE=missing`): both on
together, NDI off and on, 60 fps, a 3840×1080 canvas and the missing-runtime case. It
needs no native library.

Unit tests: `src/main/omt/*.test.ts`, `src/main/ndi/binding.test.ts`,
`src/main/net/fake-binding.test.ts`, `src/shared/omt.test.ts`.

## Platform notes

- OMT and NDI are offscreen and unaffected by the HDMI desktop guard.
- Windows shows a firewall prompt the first time OMT is switched on.
- NDI output was removed once for SDK licensing and re-added without bundling any NewTek/
  Vizrt component. NDI® is a registered trademark of Vizrt NDI AB.
- Real-hardware verification (a real receiver, Windows firewall) is still on
  [`test-checklist.md`](../test-checklist.md).
