# What GitHub cannot check for the Tauri app

`.github/workflows/tauri.yml` runs on a runner with one display, no PowerPoint, no real web helper
and quiet (off-screen) windows. A green run says nothing about the items below. Run them on the
owner's PC, after the owner agrees: several show windows or use PowerPoint.

## Checks the suites print as `skip`

Add `--backend=tauri --show-windows` to the command, on a PC with a second display to the right.

| Check, as the suite prints it | Manual step |
|---|---|
| `real second-display HDMI checks` | `node e2e/smoke.mjs`; then `docs/test-checklist.md`, "Output HDMI" |
| `pop-out position kept after relaunch` | `node e2e/popout.mjs`; or pop Notes out, move it, restart the app: it opens at the same place |
| `a saved position off every display` | `node e2e/popout.mjs` |
| `a saved pop-out off every display opens on screen after a layout switch` | `node e2e/layouts.mjs` |
| `web page on every canvas` | `npm run build:web-bridge`, then `docs/test-checklist.md`, "Deck web di WebView2" on each canvas size |

## Real devices the suites replace with fakes

| Not checked on GitHub | Manual step |
|---|---|
| PowerPoint slide show: picture, sound, raise and lower of the show | `node e2e/native-real-engine.mjs --backend=tauri --show-windows`; `docs/test-checklist.md`, "Putar PPT asli" |
| Edit in PowerPoint with a real save, also while the deck is live | `node e2e/editor-real.mjs --backend=tauri --show-windows` (takes focus) |
| Real web pages: sound, Google sign-in, Prepare, Interact with keys and wheel | `node e2e/web-engine-real.mjs --backend=tauri --show-windows`; `docs/test-checklist.md`, "Deck web di WebView2" |
| OMT and NDI on the network | `docs/test-checklist.md`, "Output OMT (network)" and "Output NDI (network)" |
| Real dialogs, drag from File Explorer, real keys (F5, Ctrl+R, Ctrl+P), audio devices | Import a PowerPoint, a video, a folder and a key visual by dialog and by drag, also on a popped-out Decks panel; press the keys; choose each audio device |
| Real clicker in the background | `docs/test-checklist.md`, "Clicker saat Bridgecast di latar belakang" |
| Operator window size and position in normal mode; no output window flashing on the operator screen | Start the app beside Electron and compare; turn HDMI and OMT on and watch the operator screen |
