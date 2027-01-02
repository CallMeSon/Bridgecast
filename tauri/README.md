# Bridgecast on Tauri 2

The Rust/Tauri version of Bridgecast (`tauri/`), sharing the React renderer in `src/renderer/`
behind a Tauri `window.api` adapter. Windows first.

Electron stands still at 0.6.1 (owner decision, 2 January 2027). New work goes into the Rust app.
An emergency repair of Electron starts from the tag `v0.6.1` with that tag's own workflows. The
Electron code is removed after the Rust app has gone well at a real event.

This folder builds on its own. It does not change how the Electron app builds, tests or releases:
the root `npm ci`, `npm run build`, `npm test`, `npm run lint` and electron-builder ignore it.

Background: the prototype report in
[`docs/migration/prototype/REPORT.md`](../docs/migration/prototype/REPORT.md) (measurements were
taken on branch `proto/tauri`; its benchmark scripts were not brought over).

## Layout

- `.cargo/config.toml`: shared Cargo target folder `C:/Users/PC/.cache/bridgecast-target`, outside
  every git worktree, so worktrees reuse compiled dependencies. Cargo finds this file from the
  current folder upwards: run `cargo` from inside `tauri/`, or set `CARGO_TARGET_DIR`.
- `crates/program-rs/`: Rust port of `src/shared/program.ts` (made and gated with rust-anything).
- `crates/js-support/`: `js.rs`, `utf16.rs` and `wire.rs`, once for every port. After
  `rust-anything bridge` or `refresh`, delete those three files from the port's `src/`, put
  `pub use js_support::{js, utf16, wire};` in place of their `pub mod` lines in its `lib.rs`, and
  add `js-support = { path = "../js-support" }` to its `Cargo.toml`.
- `src-tauri/`: the Rust core. `state.rs` (state over `program-rs`), `protocol.rs` (`slide://`
  with byte ranges; `slide_folder.rs` maps the decks folder into the app's windows so that they
  read slides, videos and PDFs straight from disk, which is far faster; a window that cannot read
  the folder keeps `slide://`), `net/` (OMT and NDI network output: one controller thread, a frame clock, a
  sender thread, `libomt` and the NDI runtime through `libloading`, and one parked window whose
  picture is taken with Windows Graphics Capture), `clicker/` (the presentation clicker: the
  supervised `key-bridge.exe` hook with a global-shortcut fallback), `slideshow/` (the native
  slideshow manager: at most two sessions, heartbeat, fallback to images and background restart,
  the engine gate in `AppState`; `powerpoint.rs` is the real engine over either the unchanged
  `ppt-bridge.exe` or, when `BRIDGECAST_PPT_PLAYER=1` is set, the windowless `ppt-player-host.exe`
  (requests are concurrent, so a 60 s open never holds back the heartbeat), `frames.rs` either
  captures a window once per deck or reads `ppt-player-host`'s shared-memory pictures
  (`player_frames.rs`) and gives every window its pictures in shared memory (`shared_memory.rs`),
  `sound.rs` sets PowerPoint's session volume (deck x master, at most 100%) or the player's sample
  gain and forwards its PCM (including per-deck player pipes) to the output windows; under test the
  real PowerPoint engine runs only with `PPT_ENGINE_REAL=1` (while `BRIDGECAST_PPT_PLAYER=1` runs
  without it), with `PPT_ENGINE_FAKE=1` the in-memory engine
  stands in, otherwise native decks play as images; output windows have square corners and no
  shadow like Electron's frameless outputs, and `npm run test:e2e:output-pixels` compares the
  picture of both apps off-screen; `editor.rs` is Edit in PowerPoint and Revert: the working copy
  `edit.*` is watched, a save is exported again from a snapshot one second after the last change
  and swapped into the deck, and while the deck is on air the new version waits as pending;
  `editor_real.rs` wires it to the library and watches the folder with a 200 ms poll, so no extra
  dependency; under test with `PPT_ENGINE_FAKE=1` the export re-uses the deck's slides),
  `updater.rs` (the update state machine over `tauri-plugin-updater` for GitHub test prereleases
  tagged `tauri-v*` carrying `latest-tauri.json`, separate from Electron's `latest.yml`; stays
  off with a clear reason until `plugins.updater.pubkey` is configured in `tauri.conf.json`, and
  uses `FakeUpdateEngine` under `PPT_UPDATE_FAKE=1`),
  `web/` (web decks: the operator rules of `WebHost` (page per deck of the open event, ready
  gate, HOLD, status broadcast, zoom, history, helper restart and reopen at the last address)
  over a page engine: `bridge.rs` drives the unchanged `native/web-bridge` helper (one WebView2
  window per deck, parked outside every display), `supervisor.rs` pings it every second,
  restarts it and reopens the pages, and after three restarts gives up (pages stay closed,
  never black); under test the in-memory helper stands in. The outputs show the helper window's
  pictures through the same `slideshow/frames.rs`, and the page's sound arrives through
  the helper's pipe into the same output gain as PowerPoint's. The page also plays on this PC
  by itself, so no window adds a copy: the host tells it its level (deck times master) and mutes
  it off air, under Black or a KV, on Mute and at level 0. The real helper runs in the app
  on Windows, and under test only with `PPT_WEB_REAL=1`; `PPT_WEB_BACKEND=electron` turns it
  off (web decks then never become ready). Includes Interact (`input.rs`), the Prepare window
  (`prepare.rs`), Sign out, capture warnings, `webOutputs`, and `HeldAcks`. Not ported yet: Chrome mode (Linux)),
  `popout.rs` (pop-out windows: only `/popout.html` may open, from `window.open` of the operator
  window, sized and placed like Electron; the operator page names each window with `?id=` so the
  core can close it when the opener closes it, see `installPopoutCloseSync` in `tauri-api.ts`),
  `capture.rs` (Windows Graphics
  Capture), `ppt.rs` (the unchanged C# helpers over JSON lines), `control.rs` (test-only control
  API, compiled only with the `e2e` cargo feature).
- `src/`: the `window.api` adapter (`tauri-api.ts`), the `slide://` URL shim (`ipc-tauri.ts`),
  the WebView2 `StreamLayer` (`TauriStreamLayer.tsx`, drawn by `painter.ts`), and the no-op `WebPrecapture`
  (`TauriWebPrecapture.tsx`, since Rust's `FrameHub` feeds the ready gate directly).
- `scripts/clean-rust.mjs`: `npm run clean:rust`.

Most commands are still the prototype's stubs over a fixed demo event. What works and what does
not is tracked per e2e check in [`docs/migration/test-matrix.md`](../docs/migration/test-matrix.md).

## Commands (Windows, PowerShell)

```powershell
cd tauri
npm ci                       # @tauri-apps/api + @tauri-apps/cli only; the rest comes from the root
npm run tauri:dev            # dev window (vite on port 1420)
npm run tauri:build          # release exe + NSIS installer in the shared target folder
npm run test:program-rs      # src/shared/program.test.ts against the Rust port (needs the napi build)
npm run clean:rust           # from the repo root too
```

`npm run clean:rust` uses `cargo sweep --time 7` when cargo-sweep (MIT) is installed; otherwise
it removes only this repo's own crates and keeps the shared dependencies. `-- --all` empties the
whole shared target folder; `-- --dry-run` prints what it would run.
