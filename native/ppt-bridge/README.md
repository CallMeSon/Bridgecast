# ppt-bridge

`ppt-bridge.exe` drives the real PowerPoint for the native slide show (spec
`docs/superpowers/specs/2026-10-27-native-slideshow-design.md`, section 2). C#, .NET Framework 4.8
(present on Windows 10/11), PowerPoint through late-bound COM (`dynamic`), no PIA needed.

**Status: window handling (open, size, strip, scroll bar, border) is verified on Windows 11 with PowerPoint
16.0 while the operator's own PowerPoint was already open (`e2e/native-real-open.mjs`), and so is `move` with a
simulated output display. The rest below was written from the object model docs.** Every
behaviour below is written from the PowerPoint object model docs and the spike notes and still has to
be checked on a Windows device (`sample-anim.pptx`: steps, After Previous, trigger, Morph, video,
hidden slide, Prev, kill `POWERPNT.EXE` while live).

## Build

```bash
scripts/build-ppt-bridge.sh        # or: npm run build:bridge
# = dotnet build native/ppt-bridge/PptBridge.csproj -c Release
# output: native/ppt-bridge/bin/Release/net48/ppt-bridge.exe (+ .exe.config)
```

Works on Linux/macOS/Windows with the .NET SDK (reference assemblies come from the NuGet package
`Microsoft.NETFramework.ReferenceAssemblies`). `electron-builder.yml` ships the output as
`resources/ppt-bridge/` (Windows build); in dev the app starts it from the path above.

## Protocol

One JSON object per line on stdin (requests) and stdout (replies, events), UTF-8. stderr is
diagnostics only. Parser: `src/main/slideshow/bridge-protocol.ts`; engine:
`src/main/slideshow/powerpoint-engine.ts`.

| Request | Arguments | Reply (besides `id`, `ok`) |
| --- | --- | --- |
| `open` | `deckId`, `file`, `width`, `height` (px), `dpi` (96), `x`, `y` (px), `behind` (true), optional `mirrorX`, `mirrorY` (px) | `windowId` (show HWND, decimal), optional `captureId` (mirror HWND, decimal), `slides`, `audio` (`pipe`/`fallback`), `audioPipe` |
| `next` / `prev` | `deckId` | `index`, `step`: where the show stands now, also when it did not move (a Next that only ended a running animation); a change is reported as an event too. The Mac helper, `lo-bridge` and the Bridgecast player answer nothing here, only the event |
| `goto` | `deckId`, `index` (0-based) | `index`, `step` |
| `close` | `deckId` | none |
| `move` | `x`, `y` (screen px), optional `windowId`, `under`, optional `mirrorX`, `mirrorY` (px) | none; moves every open show window there at its Canvas size (physical px, per-monitor DPI context). The show `windowId` goes directly below the window `under` (the app's output window), every other show to the bottom. When `mirrorX`/`mirrorY` are present, moves each open mirror window there |
| `moveMirror` | `mirrorX`, `mirrorY` (px), optional `deckId` | none; moves only the parked mirror window(s) without touching show position or Z order |
| `edit` | `file` (`edit.<ext>`) | none; opens a normal editable window |
| `setVolume` | `volume` 0..1, `muted` (false) | `applied` (`session`/`none`); PowerPoint's session level and mute, kept and re-checked every 100 ms (a session appears when PowerPoint starts to play) |
| `restoreVolume` | none | none; the sessions go back to the level and mute they had before `setVolume` |
| `ping` | none | `busy` |

Failures: `{"id":N,"ok":false,"code":"...","message":"..."}` (codes: `noapp`, `notfound`, `password`,
`open`, `nosession`, `range`, `ended`, `args`, `unknown`, `error`).

Events (no `id`):

- `{"event":"position","deckId","index","step","clicks"}`: `index` is 0-based (`View.CurrentShowPosition - 1`),
  `step` = `View.GetClickIndex()`, `clicks` = `View.GetClickCount()`. Emitted when it changes after a
  command and by a poll every 50 ms (After Previous, triggers, auto-advance; late-bound COM cannot hook
  `SlideShowNextSlide`/`SlideShowNextClick`, so the position is polled and verified after every command).
  `step` -1 means "before the slide's automatic animations". `prev` on such a slide at step 0 only rewinds them
  (same `index`, `step` -1, which stays until the next command); the app then sends `prev` once more to leave the
  slide. Everywhere else it reads -1 as step 0. Measured 2026-12-23, PowerPoint 16.0.
- `{"event":"error","deckId","message"}`: the show of that deck closed or broke.
- `{"event":"mirrorClosed","deckId"}`: the mirror window for that deck was closed by its WinEvent hook; `captureId` is now invalid.
- `{"event":"app","pid","owned"}`: the PowerPoint process the bridge uses; `owned` is true only when the
  bridge's COM object started that process (see "PowerPoint ownership"). Sent once, after creating/attaching the COM object.
- `{"event":"exited"}`: PowerPoint died (RPC disconnected). The bridge exits right after.

Closing stdin is the shutdown signal: shows are closed, audio is stopped, PowerPoint is quit only if the
bridge launched it and no other presentation is open. The bridge force-exits 8 s after stdin closed.

`ppt-bridge.exe --selftest` checks the rules that need no PowerPoint; exit code = failures (`ci.yml` runs it).

### Hang detection

The reader thread answers `ping` itself, without COM (`PingPolicy.cs`). It does **not** answer when:

- a short command or the position poll has been stuck in COM for more than 1 s;
- `open` has run for more than 60 s, the app's own limit for it, or `edit` for more than 20 s (a slow `Presentations.Open` is fine, a forever one is not);
- a PowerPoint window known to the bridge (main window, show windows) is hung:
  `IsHungAppWindow` or `SendMessageTimeout(WM_NULL, SMTO_ABORTIFHUNG, 500 ms)` fails.

The app's heartbeat (3 s) then falls back to still images, also when the next deck is being preloaded.
When the app has to stop a helper that does not end after closing stdin (5 s) it kills **only the helper
process**. A PowerPoint that the bridge launched and that hangs is **never killed automatically**: PowerPoint
is one instance per user, so the operator may have opened their own file in it after the bridge started
(`owned` is fixed at launch), and a hung PowerPoint cannot report which presentations it holds. A kill could
destroy unsaved work. After such a hang the operator closes that PowerPoint themselves; the show keeps
running as still images meanwhile. The `app` event (pid, owned) is informational only.

## What `open` does

1. Deletes the `Zone.Identifier` stream of the file (no Protected View).
2. `Presentations.Open(path, ReadOnly: true, Untitled: false, WithWindow: false)`; `DisplayAlerts = ppAlertsNone`
   only around Open / Run / Close, the previous value is always restored (try/finally). `AutomationSecurity` is 3
   (force disable) during the open, 2 (Trust Center) for `edit`, and then the previous value again; a PowerPoint
   that does not take it opens nothing.
3. `ShowType = ppShowTypeWindow` (= 2; 1 is the full-screen Speaker show), read back and the open fails if it
   is not 2, `ShowPresenterView = false`, `LoopUntilStopped = false`,
   `AdvanceMode = ppSlideShowUseSlideTimings`, `View.PointerType = ppSlideShowPointerAlwaysHidden`.
4. `ShowScrollbar = false` (the scroll bar of a window-mode show is a child window, `NUIScrollbar`, not a window
   style). The show window is the `PPTFrameClass` window that did not exist before `Run()` (set difference,
   not title or class order, so the operator's editing window can never be picked; no new window = the open
   fails and the app shows still images). One exception: a PowerPoint with no window, show or Protected View
   window (its Home screen, or after the last session closed) keeps one blank frame and `Run()` turns that same
   frame into the show, so in that state, and only when no new frame appeared, the old one is the show. If a file was
   opened in PowerPoint at the same moment the two cannot be told apart: the open fails before anything is changed and
   the app's next try (3 s) sees a PowerPoint that is not blank. A show that opened maximized (it inherits the editor's state) is
   restored, because PowerPoint refuses to size a maximized window. Window size = Canvas in points (a window
   that cannot be sized fails the open) (`px * 72 / dpi`). The frame is stripped, the DWM border colour is
   set to none and the corners to square (Windows 11 draws a 1 px border and rounds the corners, and window
   capture includes both), and the size is set a second
   time so PowerPoint re-measures its inner client (after a strip it keeps the old frame size: 16 px short on
   the right, 39 px at the bottom, slide off centre). The tool-window style (no taskbar, no Alt+Tab, no
   activation) is set, the window goes to the bottom of the Z order (`behind`), and the focus goes back to the
   previous foreground window.
5. Creates a borderless, non-activating tool window (`MirrorHost`, on a dedicated STA UI thread) at `(mirrorX, mirrorY)` (outside every display) at Canvas size in physical pixels and binds a live DWM thumbnail (`DwmRegisterThumbnail`) of the show window to it, returning its HWND as `captureId`. If DWM thumbnail registration fails (or `PPT_BRIDGE_FORCE_WGC=1` is set for testing), it falls back to `WgcMirror` (`Windows.Graphics.Capture` with `IsCursorCaptureEnabled = false` rendering into a DXGI swap chain on the same mirror window). A `SetWinEventHook` (`EVENT_OBJECT_DESTROY`, `EVENT_OBJECT_HIDE`) destroys the mirror immediately if the show window disappears so the thumbnail never renders a black frame; planned closes destroy the mirror before closing the show. If both DWM thumbnail and WGC fail, `captureId` is omitted and `mirrorFailed` is emitted (never falls back to `windowId`).
6. Next on the last click of the last shown slide is a no-op (it would end the show).

## Giving the operator's window back

Only in a PowerPoint that is not ours. Style, extended style, placement, corner setting and Z-order place of the show
window are saved before the strip and put back when the show closes and its window is still there (the border colour
cannot be read and goes back to the default). PowerPoint keeps the window of the show that ends **last** as its blank
Home window and destroys the others, also the one that was the Home window before. So the state of the original Home
window belongs to the bridge, not to one show, and goes to whichever window stays: the operator gets their Home window
back with the same look and place, maybe with another HWND. A minimized Home window is restored without activation
before `Run()`, which would otherwise take the keyboard focus, and is minimized again afterwards.

Known limits:

- A bridge that is **killed** (or crashes) during a show on a foreign Home window cannot restore it: that window stays
  without caption and taskbar button until the operator closes PowerPoint.
- A bridge that starts while an **import is still converting** attaches to the importer's PowerPoint, so it is not
  owned: its sound plays on the default device only, and the process can be left over after Bridgecast closes.

## Who is on top on the output display

The app decides this (`src/main/slideshow/placement.ts`). While HDMI is on air, `move` keeps the live show directly
under the output window, which also makes it topmost. When Program shows that deck live and the Canvas equals the
display's pixel size, the app puts its own window below the show; for anything else it puts its own window back on
top. Only the app's window moves for that, so it works while PowerPoint hangs. The Z order calls in `move` need
`SWP_NOOWNERZORDER`: without it `SetWindowPos` succeeds but a show at the bottom does not move.

This keeps the pointer out of the HDMI picture. For captured outputs (preview, OMT, NDI), Chromium 156 embeds the cursor when capturing a window directly (`set_prefer_cursor_embedded(true)`), so Windows captures the parked mirror window (`captureId`) instead of the show window (`windowId`): the operator's pointer never enters the mirror's off-screen rect and DWM thumbnails do not include the pointer.

## PowerPoint ownership

PowerPoint is one process. The bridge sets `ownsApp` only if exactly one `POWERPNT.EXE` is new after it created
the COM object (a process that is still shutting down, such as the importer's, does not count as "before"), that
process was started for automation (command line has `-Embedding`, read through WMI; no answer in 3 s = not owned),
and it is still alive when a show opens (only its windows are then taken for the show). If the operator opens PowerPoint at that same moment, their process has no `-Embedding`
and stays theirs; anything unclear (no command line, two new processes, another pid) means not owned. Quit is called
only for an owned process that is still `POWERPNT`, with no presentation and no Protected View file open, and only through COM `Quit()`.
The bridge never kills a PowerPoint process. A foreign PowerPoint is used and left running;
its own presentations are never closed and its alerts setting is not changed. Its sound is not captured (`open`
replies `audio:"device"`; the app shows "PowerPoint sound plays on this PC's default device only."). Its level and mute
follow `setVolume` only while a Bridgecast deck is on air and go back with `restoreVolume` or on shutdown.

## Audio

`Audio.cs` is isolated; any failure there only means `audio: "fallback"` in the `open` reply.

- Main path: WASAPI process loopback. `ActivateAudioInterfaceAsync` on `VAD\Process_Loopback` with
  `AUDIOCLIENT_ACTIVATION_PARAMS` (`PROCESS_LOOPBACK`, `INCLUDE_TARGET_PROCESS_TREE`, PowerPoint pid) in a
  `VT_BLOB` PROPVARIANT, `IAudioClient.Initialize` with `LOOPBACK | EVENTCALLBACK | AUTOCONVERTPCM` and an
  explicit 48 kHz stereo float format, `IAudioCaptureClient` packets. Needs Windows 10 2004 or later.
- The PCM (interleaved float32 little-endian, 48 kHz, 2 channels, raw, no header) goes to the named pipe
  `\\.\pipe\pptshare-audio-<bridge pid>` (reported as `audioPipe`). While no reader is connected, frames
  are dropped. Task 6 connects the reader.
- Level and mute: `setVolume` sets the master volume and mute of the PowerPoint audio sessions
  (`IAudioSessionManager2`, `ISimpleAudioVolume`) in every mode. The process loopback capture is taken after
  the session volume and mute (measured 2026-12-18: session 0.3 gives -10.4 dB in the capture, mute gives silence),
  so the PC and the captured copy always have the same level.
- Whenever the level or mute is changed, the original level and mute state are remembered and written to
  `%LOCALAPPDATA%\Bridgecast\audio-restore.json`. They are put back before the shows are closed on a clean
  shutdown. `ppt-bridge.exe --restore-audio` (one-shot, no COM for PowerPoint itself) restores them for any
  session of the same application that exists; the app runs it at engine start and after an abnormal helper
  exit (crash, hang kill). It can only restore a session that exists; otherwise the entry stays in the file
  (deleted after restore or after 7 days).
