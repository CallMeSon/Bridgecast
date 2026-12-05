# Cursor-Free PowerPoint Capture (Mirror Window) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Base Branch:** Base all implementation code on branch `CallMeSon/ui-library` (`ccce86b`, not yet merged into `CallMeSon/dev`).

**Goal:** Eliminate the mouse pointer from captured PowerPoint slide shows (Program preview, OMT, NDI, and non-native-size HDMI) while keeping motion, video, and 3D models live, with a cursor-free Windows Graphics Capture (WGC) fallback into the mirror window if DWM thumbnail creation fails.

**Architecture:**
- **Main path (Tasks 1–7):** `native/ppt-bridge` creates a small borderless, non-activating tool window (`Mirror.cs`) parked outside every display and binds it to the PowerPoint show window via `DwmRegisterThumbnail`. `Bridge.cs` returns `captureId` (the mirror HWND) alongside `windowId` (the real show HWND, still used by `placement.ts` to raise/place PowerPoint on HDMI). `SlideShowManager.captureWindowId(deckId)` feeds `slideshow:sourceId` on Windows so `desktopCapturer` / `getUserMedia` / `StreamLayer` capture the mirror, never the show window.
- **WGC fallback (Tasks 8–10):** If `DwmRegisterThumbnail` cannot be created on a machine, `Mirror.cs` falls back to `WgcMirror` (adapted from `.superpowers/cursor-spike/helper/Wgc.cs`) using `Windows.Graphics.Capture` with `GraphicsCaptureSession.IsCursorCaptureEnabled = false` rendering into a DXGI swap chain on the same parked mirror window. Frames reach `StreamLayer` through the **exact same** `desktopCapturer` → `getUserMedia` (`chromeMediaSource: 'desktop'`) → `StreamLayer` route with zero renderer changes. Only if **both** DWM thumbnail and WGC fail does Bridgecast omit `captureId`, show the slide PNG, and report it to the operator (never falling back to direct capture of the show window).

**Tech Stack:** C# (.NET Framework 4.8, Win32 DWM/WinEventHook, Windows.Graphics.Capture / D3D11 / DXGI), Electron 45, TypeScript, Vitest (node env, no jsdom), Playwright e2e (`e2e/native-real-open.mjs`).

**Spec & Evidence:**
- Spec: `docs/superpowers/specs/2026-12-05-ppt-video-interact-design.md`
- Spike report: `.superpowers/cursor-spike/REPORT.md` (proven on real PowerPoint 2026-12-05: 0 cursor in every frame, never black, 3D model keeps moving, frame count equal to direct capture).

## Global Constraints

- **Never black, never desktop:** The mirror can only show one window, never the desktop. A WinEvent hook (`EVENT_OBJECT_DESTROY`, `EVENT_OBJECT_HIDE`) must destroy the mirror immediately when the show window disappears so the DWM thumbnail never renders a black frame.
- **Never kill foreign PowerPoint:** The bridge never kills a `POWERPNT.EXE` it did not start, and never auto-kills a hung one it started.
- **No cursor in Program picture:** Main path captures the mirror, never the show window. If DWM thumbnail fails, fall back to WGC (`IsCursorCaptureEnabled = false`) into the mirror window. Only if both fail: show the slide PNG and report it to the operator (never direct capture of the show window).
- **Keep HDMI Z-order raising:** Keep the raised real PowerPoint window on HDMI (`ShowStage` in `src/main/slideshow/placement.ts`) for now; whether the mirror makes it unnecessary is a later decision.
- **Testing rules:** Vitest runs in `node` environment with **no jsdom**; pure logic lives in `.ts` modules. Windows-only parts (`native/ppt-bridge`, `e2e/native-real-open.mjs`) must be verified on the user's Windows PC (`npm run build:bridge`, `node e2e/native-real-open.mjs`).
- **Commits:** `git -c user.name="Gerson Sebastian" -c user.email="sebastiangerson24@gmail.com" commit ...`, no `Co-Authored-By` or `Generated with` lines.

## Risks & Mitigations (from `REPORT.md` section 5)

| Risk | Mitigation & Covering Task |
| --- | --- |
| **(a) PowerPoint in a thumbnail unproven across all media** (video, Morph, 3D, DRM-protected media) | Task 7 verifies real PowerPoint (including `Test bridgecast.pptx` with video + 3D model) on Windows; Tasks 8–9 provide WGC fallback (`IsCursorCaptureEnabled = false`) if DWM thumbnail fails or is blank. |
| **(b) Multiple displays with different DPI** | Task 1 runs the mirror STA thread with `PER_MONITOR_AWARE_V2` and sizes the mirror in physical pixels; Task 4 computes `parkAt` in physical screen pixels (`dipToScreenRect`) and re-parks on `display-added` / `display-metrics-changed`; Task 7 verifies on Windows. |
| **(c) Windows 10 compatibility** (not tested; DWM thumbnail is Vista+, WGC `IsCursorCaptureEnabled` needs Win10 2004 build 19041+, `IsBorderRequired` needs Win11) | Task 1 uses DWM thumbnail as primary (Vista+) and lets `DwmSetWindowAttribute` fail harmlessly before Win11; Task 8 guards `IsCursorCaptureEnabled` / `IsBorderRequired` via `ApiInformation.IsPropertyPresent` and refuses WGC if cursor cannot be hidden, falling back to PNG in Task 10. |
| **(d) Virtual desktop switch, RDP, sleep, GPU reset** | Task 1 ties mirror lifetime to WinEvent hook + session close; Task 7 checks on Windows; Tasks 8–10 fall back cleanly to WGC or slide PNG if capture/thumbnail breaks. |
| **(e) Show larger than its display** | Task 1 sizes the mirror to Canvas pixels independently of display size; Task 7 verifies on Windows. |
| **(f) `fSourceClientAreaOnly` is off** | Task 2 runs `StripFrame` before creating the mirror so the show has no title bar/border, and `Mirror.cs` sets `clientOnly = 0` (matching `REPORT.md` section 5). |

---

## Part 1: DWM Thumbnail Mirror (Main Path)

### Task 1: Mirror window and DWM thumbnail in `native/ppt-bridge`

**Files:**
- Modify: `native/ppt-bridge/PptBridge.csproj`
- Modify: `native/ppt-bridge/Native.cs`
- Create: `native/ppt-bridge/Mirror.cs`

**Exact Change:**
- `PptBridge.csproj`: add `<Reference Include="System.Windows.Forms" />` and `<Reference Include="System.Drawing" />` (net48 framework assemblies, matching `.superpowers/cursor-spike/helper/Program.cs`).
- `Native.cs`: add P/Invoke declarations for:
  - `dwmapi.dll`: `DwmRegisterThumbnail(IntPtr dst, IntPtr src, out IntPtr id)`, `DwmUnregisterThumbnail(IntPtr id)`, `DwmUpdateThumbnailProperties(IntPtr id, ref THUMBNAIL_PROPERTIES props)` and `THUMBNAIL_PROPERTIES` struct (`Pack = 4`: `dwFlags`, `rcDestination`, `rcSource`, `opacity`, `fVisible`, `fSourceClientAreaOnly`).
  - `user32.dll`: `SetWinEventHook`, `UnhookWinEvent`, `WinEventProc` delegate, constants `EVENT_OBJECT_DESTROY = 0x8001`, `EVENT_OBJECT_HIDE = 0x8003`, `OBJID_WINDOW = 0`, `WM_MOUSEACTIVATE = 0x21`, `MA_NOACTIVATE = 3`.
- `Mirror.cs`:
  - `MirrorHost` owning **one dedicated STA thread** with a WinForms `Application.Run()` message loop (separate from the COM thread so mirrors stay alive and responsive even if PowerPoint hangs).
  - `MirrorWindow` (`Form`): borderless (`FormBorderStyle.None`), `ShowWithoutActivation => true`, `WS_EX_NOACTIVATE | WS_EX_TOOLWINDOW` (and `~WS_EX_APPWINDOW`), `WM_MOUSEACTIVATE` returns `MA_NOACTIVATE`, `DWMWA_WINDOW_CORNER_PREFERENCE = DWMWCP_DONOTROUND`, `DWMWA_BORDER_COLOR = DWMWA_COLOR_NONE`.
  - `Create(IntPtr showHwnd, int w, int h, int x, int y)` marshals onto the mirror STA thread (under `PER_MONITOR_AWARE_V2`), creates and places the mirror at `(x, y, w, h)` with `HWND_BOTTOM` + `SWP_NOACTIVATE`, calls `DwmRegisterThumbnail(mirrorHwnd, showHwnd, out thumbId)` and `DwmUpdateThumbnailProperties` (full rect `0, 0, w, h`, `opacity = 255`, `fVisible = 1`, `fSourceClientAreaOnly = 0`), and registers `SetWinEventHook` on `showHwnd`'s `pid`/`tid` for `EVENT_OBJECT_DESTROY` and `EVENT_OBJECT_HIDE` (`idObject == OBJID_WINDOW && hwnd == showHwnd`) to unregister the thumbnail and close/dispose the mirror immediately.
  - `Move(IntPtr mirrorHwnd, int x, int y, int w, int h)` and `Destroy(IntPtr mirrorHwnd)` marshal safely to the mirror STA thread (`Destroy` unhooks WinEvent, calls `DwmUnregisterThumbnail`, closes the `Form`).
  - If `DwmRegisterThumbnail` or `DwmUpdateThumbnailProperties` returns non-zero HRESULT, clean up and return `IntPtr.Zero` (do not throw).

**Tests / Verification:**
- Compiles cleanly on Linux and Windows:
  - Command: `npm run build:bridge` (expected: exit code 0, produces `native/ppt-bridge/bin/Release/net48/ppt-bridge.exe`).
- Runtime behavior verified on user's Windows PC in Task 7.

---

### Task 2: Wire `MirrorHost` into `Bridge.cs` (`Open`, `Move`, `CloseSession`, `Poll`, `Shutdown`)

**Files:**
- Modify: `native/ppt-bridge/Bridge.cs`

**Exact Change:**
- Add `public IntPtr MirrorHwnd;` to `Bridge.Session` and `readonly MirrorHost mirrors = new MirrorHost();` to `Bridge`.
- `Open`:
  - Read optional `mirrorX` and `mirrorY` (defaulting to `-wPx - 200, 0` if omitted).
  - After `StripFrame(s.Hwnd, ...)` and `ToolWindow(s.Hwnd, behind)`, call `s.MirrorHwnd = mirrors.Create(s.Hwnd, s.W, s.H, mirrorX, mirrorY)`.
  - In the `open` reply dictionary: keep `"windowId"` as `((long)s.Hwnd).ToString()` (needed by `placement.ts` / `move`), and if `s.MirrorHwnd != IntPtr.Zero`, add `{ "captureId", ((long)s.MirrorHwnd).ToString() }`. If `s.MirrorHwnd == IntPtr.Zero`, omit `captureId` (never put `s.Hwnd` in `captureId`).
- `Move`:
  - Read optional `mirrorX` and `mirrorY` (if both present, call `mirrors.Move(s.MirrorHwnd, mirrorX, mirrorY, s.W, s.H)` for every open session with a valid `MirrorHwnd`).
- `CloseSession`, `Poll` (on 3-fail / `BridgeException` cleanup), `Open` (catch cleanup), and `Shutdown`:
  - Destroy `s.MirrorHwnd` **before** calling `s.Win.View.Exit()` / `s.Pres.Close()`, so the mirror never outlives its source.
  - In `Shutdown`, dispose `mirrors` after closing sessions.

**Tests / Verification:**
- Command: `npm run build:bridge` (expected: exit code 0).
- Runtime behavior verified on user's Windows PC in Task 7.

---

### Task 3: Carry `captureId` through `EngineSession`, `PowerPointEngine`, and `SlideShowManager`

**Files:**
- Modify: `src/main/slideshow/engine.ts`
- Modify: `src/main/slideshow/powerpoint-engine.ts`
- Modify: `src/main/slideshow/manager.ts`
- Test: `src/main/slideshow/powerpoint-engine.test.ts`
- Test: `src/main/slideshow/manager.test.ts`

**Exact Change:**
- `src/main/slideshow/engine.ts`:
  - Add `captureId?: string | null` to `EngineSession` (`undefined` = engine has no separate mirror, e.g. macOS/Linux/FakeEngine; `string` = mirror HWND; `null` = mirror failed on Windows, do not fall back to `windowId`).
  - Add optional `setMirrorAt?(x: number, y: number): Promise<void>` to `SlideShowEngine`.
- `src/main/slideshow/powerpoint-engine.ts`:
  - Add `mirrorAt?: { x: number; y: number }` state (default `{ x: -2120, y: 0 }`) and `setMirrorAt(x: number, y: number): Promise<void>` (updates stored `mirrorAt` and sends `move` with `{ ...this.at, mirrorX: x, mirrorY: y }` if `this.live` is running; also include `mirrorX: this.mirrorAt.x, mirrorY: this.mirrorAt.y` in `open` and `setPlacement` `move` calls on `win32`).
  - In `open`: on `win32` (`(this.opts.platform ?? process.platform) === 'win32'`, or pass `platform` in `PowerPointEngineOptions` for testability), set `captureId: typeof res.captureId === 'string' && res.captureId ? res.captureId : null` on the returned `EngineSession`. On non-`win32` (e.g. `darwin`), leave `captureId` `undefined`.
- `src/main/slideshow/manager.ts`:
  - Add `captureWindowId(deckId: string): string | null`:
    - Look up `e = this.entries.get(deckId)`. If `!e?.session || e.closing`, return `null`.
    - If `e.session.captureId !== undefined`, return `e.session.captureId` (returns the mirror HWND or `null`, **never** `e.session.windowId`).
    - Otherwise (`captureId === undefined`, i.e., `FakeEngine`, Linux, macOS), return `e.session.windowId`.
  - Keep `windowId(deckId)` returning `e.session.windowId` for `ShowStage` (`placement.ts`).
  - Add `setMirrorAt(x: number, y: number): Promise<void>` delegating to `this.engine.setMirrorAt?.(x, y)`.

**Tests (Vitest, node env):**
- `src/main/slideshow/powerpoint-engine.test.ts`:
  - `open` on `win32` with `captureId: '9999'` sets `session.captureId === '9999'` and `session.windowId === '1049870'`.
  - `open` on `win32` without `captureId` sets `session.captureId === null` (not `undefined`, not `windowId`).
  - `open` and `setMirrorAt` send `mirrorX` and `mirrorY` to `ppt-bridge`.
- `src/main/slideshow/manager.test.ts`:
  - `captureWindowId(deckId)` returns `captureId` when `session.captureId` is a string.
  - `captureWindowId(deckId)` returns `null` when `session.captureId === null` (never falls back to `windowId`).
  - `captureWindowId(deckId)` returns `windowId` when `session.captureId === undefined` (`FakeEngine` / non-Windows).
- Command: `npx vitest run src/main/slideshow/powerpoint-engine.test.ts src/main/slideshow/manager.test.ts` and `npm run typecheck`.

---

### Task 4: Shared `parkAt`, `slideshow:sourceId` uses `captureWindowId`, and re-park on display change

**Files:**
- Create: `src/main/park.ts`
- Create: `src/main/park.test.ts`
- Modify: `src/main/index.ts`

**Exact Change:**
- `src/main/park.ts`:
  - Export `parkAt(displays: readonly { x: number; y: number }[], width: number): { x: number; y: number }`:
    - If `displays.length === 0`, return `{ x: -width - 200, y: 0 }`.
    - `left = Math.min(...displays.map((d) => d.x))`, `top = Math.min(...displays.map((d) => d.y))`.
    - Return `{ x: left - width - 200, y: top }`.
- `src/main/index.ts`:
  - Replace the inline `parkAt` in `WebView2PageBackend` wiring with the shared `parkAt(screen.getAllDisplays().map((d) => d.bounds), canvas.width)`.
  - Wire `PowerPointEngine` with physical-pixel parking using `parkAt(screen.getAllDisplays().map((d) => screen.dipToScreenRect(null, d.bounds)), state.state.canvas.width)`.
  - In `Invoke.slideshowSourceId` handler: replace `host.manager.windowId(deckId)` with `host.manager.captureWindowId(deckId)`.
  - Listen to `screen.on('display-added', repark)` and `screen.on('display-metrics-changed', repark)` (cleaned up on `app.on('will-quit', ...)`) to recompute the mirror parking spot for `state.state.canvas.width` and call `void host.manager.setMirrorAt(x, y)`.
  - *(Note: `web-bridge` has the same re-park gap when a display is added over its parking spot, and `web-bridge`'s `resize` command currently takes only `width`/`height`; leave `web-bridge` untouched here to keep scope tight.)*

**Tests (Vitest, node env):**
- `src/main/park.test.ts`:
  - Single display at `(0, 0)` with width 1920 → `{ x: -2120, y: 0 }`.
  - Multiple displays including negative coordinates (e.g. `x: -1920, y: -200` and `x: 0, y: 0`) → `{ x: -1920 - width - 200, y: -200 }`.
  - Empty display list → `{ x: -width - 200, y: 0 }`.
- Command: `npx vitest run src/main/park.test.ts` and `npm run typecheck`.

---

### Task 5: Update comments in `src/renderer/src/stream.ts` and protocol docs in `native/ppt-bridge/README.md`

**Files:**
- Modify: `src/renderer/src/stream.ts`
- Modify: `native/ppt-bridge/README.md`

**Exact Change:**
- `src/renderer/src/stream.ts`: update the comment above `cursor: 'never'` in `desktopConstraints` to state that Windows captures the parked mirror window (DWM thumbnail, or WGC fallback with cursor disabled) so the mouse pointer is never in the captured picture.
- `native/ppt-bridge/README.md`: document `mirrorX`, `mirrorY` on `open` / `move`, `captureId` in `open` reply, the mirror window + WinEvent hook lifecycle, and update the pointer paragraph under "Who is on top on the output display".

**Tests / Verification:**
- Command: `npm run typecheck` and `npm run lint` (no new lint errors).

---

### Task 6: Extend `e2e/native-real-open.mjs` for mirror verification

**Files:**
- Modify: `e2e/native-real-open.mjs`

**Exact Change:**
- Add assertions checking:
  1. The mirror window exists (`captureWindowId` / `desktopCapturer` window source), is sized to Canvas in physical pixels, and its `GetWindowRect` lies completely outside every display's bounds.
  2. When the OS pointer is over the show window area (or during the capture check), no pointer appears in the captured output while the show is under the output.
  3. After closing the session/app, the mirror window is gone (`IsWindow` is false) and keyboard focus (`GetForegroundWindow`) never moved to the mirror or show window.

**Tests / Verification:**
- Syntax check: `node --check e2e/native-real-open.mjs`
- Full run requires the user's Windows PC (Task 7).

---

### Task 7: Windows PC Verification (Mirror Path)

**Files:** None (verification only, on the user's Windows PC).

**Exact Checks:**
1. Build bridge and app: `npm run build:bridge; npm run build`.
2. Run `node e2e/native-real-open.mjs` with `fixtures/sample-anim.pptx` and again with `DECK="C:/ppt-share/Test bridgecast.pptx"` (verifies video + 3D model keep moving, 0 cursor in frames, never black, mirror outside all displays, mirror destroyed on close, focus unchanged).
3. Manual check on Windows: connect/move a second display (different DPI / negative coordinates) while a native deck is live and confirm the mirror re-parks outside all displays without showing the pointer.

---

## Part 2: WGC Cursor-Free Fallback (Own Task Group)

**How frames reach `StreamLayer`:**
`WgcMirror` adapts `.superpowers/cursor-spike/helper/Wgc.cs`. It creates a D3D11 device + DXGI `IDXGISwapChain1` targeting the **same parked mirror window** (`dst` HWND), starts a `Windows.Graphics.Capture` `GraphicsCaptureSession` on the PowerPoint show window (`src` HWND) with `IsCursorCaptureEnabled = false`, and copies each `FrameArrived` texture into the swap chain's back buffer and calls `Present(0, 0)`. Because the frames are presented into the parked mirror window, they reach `StreamLayer` through the **exact same route** as the DWM thumbnail: `desktopCapturer.getSources(['window'])` → `slideshow:sourceId` (`captureId`) → `getUserMedia` (`chromeMediaSource: 'desktop'`) → `StreamLayer`. No new IPC frame transport or renderer code is needed.

### Task 8: Compile `WgcMirror.cs` in `native/ppt-bridge`

**Files:**
- Create: `native/ppt-bridge/WgcMirror.cs` (adapted from `.superpowers/cursor-spike/helper/Wgc.cs`)
- Modify: `native/ppt-bridge/PptBridge.csproj`

**Exact Change:**
- Add WinRT / Windows 10 SDK references in `PptBridge.csproj` (e.g. `Microsoft.Windows.SDK.Contracts` or net48 WinMD references + `System.Runtime.WindowsRuntime`) so `Windows.Graphics.Capture`, `Windows.Graphics.DirectX.Direct3D11`, and `Windows.Foundation.Metadata.ApiInformation` compile cleanly under `dotnet build` on both Linux and Windows.
- Port `.superpowers/cursor-spike/helper/Wgc.cs` to `PptBridge.WgcMirror` (`IDisposable`):
  - Check `ApiInformation.IsPropertyPresent("Windows.Graphics.Capture.GraphicsCaptureSession", "IsCursorCaptureEnabled")`; if false (Windows < 10 2004), throw/fail immediately so Bridgecast never starts a WGC session that embeds the cursor.
  - Set `session.IsCursorCaptureEnabled = false`; if `IsBorderRequired` is present (Windows 11), set `session.IsBorderRequired = false`.
  - Subscribe to `item.Closed` and dispose cleanly on `Dispose()` (stop `session`, dispose `pool` and `item`, `Marshal.Release` on `sc`, `ctx`, `dev`, `dxgi`, `adapter`, `factory`).

**Tests / Verification:**
- Command: `npm run build:bridge` (must compile cleanly on Linux and Windows).

---

### Task 9: Wire `WgcMirror` fallback into `Mirror.cs` and `Bridge.cs`

**Files:**
- Modify: `native/ppt-bridge/Mirror.cs`
- Modify: `native/ppt-bridge/Bridge.cs`

**Exact Change:**
- In `Mirror.cs`:
  - Try DWM thumbnail first (`DwmRegisterThumbnail` + `DwmUpdateThumbnailProperties`), unless `PPT_BRIDGE_FORCE_WGC=1` (test hook).
  - If DWM thumbnail fails (or `PPT_BRIDGE_FORCE_WGC=1`), keep the parked mirror window `dst` and call `WgcMirror.Start(showHwnd, mirrorHwnd, w, h)`.
  - If `WgcMirror.Start` succeeds, return `mirrorHwnd` as `captureId` (and log that WGC fallback is active).
  - If **both** DWM thumbnail and `WgcMirror.Start` fail (or creating `MirrorWindow` itself fails), dispose the mirror window and return `IntPtr.Zero` so `Bridge.cs` omits `captureId`.
- In `Bridge.cs`: ensure `Destroy` disposes `WgcMirror` (if active) before destroying the mirror HWND.

**Tests / Verification:**
- Command: `npm run build:bridge`.
- Windows PC check: run `PPT_BRIDGE_FORCE_WGC=1` with `node e2e/native-real-open.mjs` to prove the WGC path keeps motion with 0 cursor.

---

### Task 10: Operator reporting and PNG fallback when both mirror and WGC fail

**Files:**
- Modify: `src/main/slideshow/capture.ts`
- Modify: `src/main/slideshow/manager.test.ts`
- Modify: `src/main/slideshow/capture.test.ts`

**Exact Change:**
- Verify end-to-end main-process behavior when `captureId === null` on Windows (both DWM mirror and WGC failed):
  - `manager.captureWindowId(deckId)` returns `null` (never `windowId`).
  - `slideshow:sourceId` calls `slideshowSourceId(null, ...)` which rejects with `SOURCE_NOT_FOUND` (`'The slide show window cannot be captured. The output shows still slides.'`).
  - `StreamLayer` catches the rejection, displays the slide's PNG (`poster`), and invokes `onFailed(true)` so the operator UI reports the capture failure (never showing the pointer).
- Add/verify unit tests in `manager.test.ts` and `capture.test.ts` covering `captureId: null` → `captureWindowId` returns `null` → `slideshowSourceId` throws `SOURCE_NOT_FOUND`.

**Tests (Vitest, node env):**
- Command: `npx vitest run src/main/slideshow/powerpoint-engine.test.ts src/main/slideshow/manager.test.ts src/main/slideshow/capture.test.ts src/main/park.test.ts` and `npm run typecheck` and `npm run lint`.
