# Tauri on Windows: for the owner's review (24 December 2026)

Nothing is merged. #157 to the PR that adds this file are open and stacked (order in `HANDOFF.md`).
The Electron app is unchanged and stays the shipping product.

## The build to try

- File: `C:\Users\PC\.cache\bridgecast-review\Bridgecast Tauri_0.1.3_x64-setup.exe`
- Size: 9,536,488 bytes
- SHA-256: `000bd6e084fd65e3b98c692c4bba23474a174d33a0603418c3435e99862918de`
- Built from `f7b31108` on `chore/tauri-0.1.3` (later commits change documents only). It was **not
  installed or started**.
- New since 0.1.2:
  - A take shows the right slide at once on a heavy deck, and "Audience sees slide N" waits for
    that picture (#193).
  - PowerPoint: Back works when the show cannot leave a slide, and a press while PowerPoint is
    still moving is not undone (#188, #194).
  - A damaged event list is never overwritten by the copy from Electron, one failed display query
    keeps the output where it is, and one web page that cannot reopen no longer stops the others
    (#194).
- The compact deck menu is not in it.
- The earlier installers, 0.1.0 to 0.1.2, are still next to it.
- Unsigned. It installs next to Electron Bridgecast and uses its own folder, `%APPDATA%\bridgecast-tauri`.
- It contains `libomt.dll` and `libvmx.dll` copied from the installed Electron app.

### Known problems

- **The app can stop answering** under heavy load (#196). The windows keep the last picture, and
  only a restart helps. It was seen in automated tests only, and 0.1.2 does it too.
- A deck of very large pictures (4K, 25 MB each, made for the test) is still late in this app when
  you click quickly: up to 2.6 s behind after ten quick presses. The 140 MB PDF is not (at most
  0.3 s).

To bring your events over once: close both apps, then start `bridgecast-tauri.exe
--copy-from-electron` from the install folder. A message box says the copy is running; leave both
apps closed until a second box says how many files were copied, or why it could not. A copy that
stopped half way can be run again. The Electron folder is only read.

## Dependency

`webview2-com` (#165) is a direct dependency, MIT, pinned to 0.39.1 (the version wry already
builds). Approved by the owner on 2026-12-23. It reads the path of a picked or dropped file, and
#171 uses it to notice a dead output renderer.

## What works

The console, events, sections, KV, imports (PowerPoint, PDF, image, video, folder, web page), Program
and preview, HDMI output, OMT and NDI output, web decks, native PowerPoint slide show with Edit and
Revert, mixer, clicker, dock layouts and pop-outs, settings, tour.

Evidence, all quiet (fake PowerPoint, fake web helper, fake OMT/NDI, off-screen windows):

- `smoke`, `preview`, `settings`, `new-event`, `file-paths`, `tour`, `network`, `clicker`, `native`,
  `update`, `journey-show`, `web-bridge`, `mixer`, `media-omt`, `soak` pass.
- `popout`, `dock`, `layouts`, `layout` fail the same checks as on Electron (`HANDOFF.md`).
- HDMI pixels: Tauri and Electron differ by 0.00 on a 16:9 and a 4:3 slide (`test:e2e:output-pixels`).
- Data: each app reads what the other wrote; `%APPDATA%\bridgecast` unchanged
  (`tauri/scripts/verify-data-safety.mjs`).
- Every untested and manual criterion has a status with evidence in `test-matrix.md`
  (`ac-evidence.json`): a named test, the shared file, both code paths, or "needs your session".

## Differences from Electron

**Not there on Tauri**

- No second web backend. If the web helper fails a fourth time without five quiet minutes between,
  web decks show an error and keep their last picture until Reload or Edit URL starts the helper
  again; Electron moves them to its built-in browser. `PPT_WEB_BACKEND=electron` leaves web decks
  without pages. No clamped-window warning and no ad blocker fallback (neither app blocks ads in the
  WebView2 helper).
- No in-app update until you set the updater public key and publish a test release.
- No `web.log` file; web diagnostics go only to the console, which a release build does not have.
- The pop-out has no permission-deny handler (AC-045.13).
- Linux and macOS.

**Behaves differently**

- Windows: Electron has a hidden menu bar (Alt shows it; F11 full screen, Ctrl+W closes the window).
  Tauri has none of these.
- Capture: page and slide show windows are captured with Windows Graphics Capture, not
  `desktopCapturer`. Picture, mouse pointer and native pop-up lists need a real look.
- After an output renderer crash Electron keeps the last frame on screen until the new window is
  ready. WebView2 may show a blank page for about a second.
- A crash of the WebView2 browser process takes every window with it. The app starts itself again
  with the same event, deck, slide, click step, KV, Black, Freeze, zoom and video position, and says
  so on the console. While it starts, a still of the slide (or KV, or black) stays on the second
  display, without zoom; a video shows its poster and a web page its last snapshot. That still stays
  until the new output is up, however long the start takes. A web deck comes back on HOLD with that
  snapshot on the output, at the address it was on; the operator presses Resume web when the page is
  right. A held or frozen web frame cannot be rebuilt: the output shows the page's last saved
  picture. Three restarts in two minutes are the limit: on the next crash the app says what to do
  and ends. Each process failure is one line (time, kind, reason,
  exit code) in `crash.log` in the data folder, at most 64 KB. A normal start is off air. In
  Electron the browser process is the app itself, so there is nothing to compare.
- Data: its own folder; web sign-ins are not shared with Electron; theme, layouts and tour state are
  copied only by `--copy-from-electron`.
- Error texts: the "... is not valid. Reload the app" family (section name, slide order, deck name,
  clicker, send content only, Archived, Interact) is replaced by Tauri's own argument error; only a
  fault in the app can send such a value. A few "not found" sentences are worded differently (target
  event, slide, KV, PDF, video, slide image).
- Both apps can be open at the same time (separate folders). Do not run both at a show: each would
  drive the second display.

**The same in both apps, but not as `FEATURES.md` says**

- AC-040.15: the app shows "Works when Bridgecast is in the background" with checkboxes.
- AC-024.9: the capture-failure sentence is only logged.

## Never tried

- A real installer run, including the NDI Runtime download and the UAC prompt.
- Real NDI or OMT receivers; the OMT libraries inside the package.
- A real second display on the current stack, unplugging it, and real audio devices.
- Real PowerPoint video, sound and animation. `native-real-engine` (17 ok), `web-engine-real`
  (11 ok) and `editor-real` last ran on the #144 to #146 stack, before everything above.
- Real web pages (`e2e/web.mjs` needs Electron's page window), Google sign-in, Prepare.
- The message box for a start that fails, and focus on a second start.
- `tauri/src` (the bridge between page and core) is not type-checked by any `tsconfig`.
- The crash restart on a real second display. On GitHub it runs with made-up displays and
  off-screen windows (`.github/workflows/tauri.yml`).

## One real session (about an hour)

Install, then, with the second display connected and nothing else using PowerPoint:

1. Import a PowerPoint with video, sound and animations; a PDF; a video; an image folder; a KV.
   Drag one of them from Explorer onto Decks, drag a deck and a section to a new place, and drag a
   dock panel to another edge (no test can drive Windows' own drag).
   Use the dialog for some and drag from File Explorer for others, once onto a popped-out Decks panel.
2. Show it on the second display. Next, Prev, Freeze, Black, KV, Zoom. Watch for the desktop, black
   frames and a mouse pointer. Listen for sound from one place only.
   Pick each sound device by name and listen on it. After a copy from Electron, pick the saved
   device once more: WebView2 gives the same device another id.
3. Add a web page, sign in to Google, take it, click in Prepare with Interact, pull the network and
   press Reload (HOLD), then Sign out of all websites. On a heavy live page, press Next and use
   Interact while it loads: Black and Freeze answer at once.
4. Turn on OMT, then NDI, and check picture and sound on a receiver. With sound on air, add a
   large video from a USB stick: Black, Next and the clicker answer during the copy, and the sound
   at the receiver has no gaps.
5. Clicker with another app in front.
6. Edit a live PowerPoint deck in PowerPoint; take it off air and see the change.
7. Unplug and replug the second display. Unplugged, the console says so and nothing of the output
   appears on the operator screen, also not for a moment; replugged, the picture is back by itself.
   Minimise the console with a pop-out open.
8. Start the app a second time; close and reopen it and check layouts and pop-outs.
9. Close the console while the output is on and a PowerPoint deck is live: the app ends, PowerPoint
   keeps its own volume and the clicker keys work in other apps again.
10. With a web deck on air, end `web-bridge.exe` in Task Manager four times, a few seconds apart:
    the output keeps its picture, the deck reads Error with a message; Reload brings the page back.
11. Run `--copy-from-electron` into an empty folder (`--data-dir`): the running box appears, closes
    by itself, and the result box follows.
12. With two or three displays, choose the second one for the output, then reboot, re-dock or swap
    the cables' order: the output comes back on the same monitor, listed by its own name.
