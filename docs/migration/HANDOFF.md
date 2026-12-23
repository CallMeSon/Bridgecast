# Tauri migration: handoff (2026-12-23)

The Windows migration is ready for the owner's review: start with `REVIEW.md` next to this file. Read `test-matrix.md` next to this file for the AC counts (393 auto ACs, 304 passing on Tauri at the last regeneration).

## Open PRs, in stack order

Owner decision, 23 December 2026: finish the Windows migration end to end, **merge nothing**. The owner reviews the result first. #144-#155 are in `main`. New work stacks: each PR is based on the previous branch, `ci.yml` is dispatched on every head, and nothing is retargeted to `main`.

| Order | PR | Branch | Base |
|---|---|---|---|
| 1 | #157 | `migrate/p1s4-quiet-park` | `main` |
| 2 | #158 | `migrate/p1s4-web-keys` | `migrate/p1s4-quiet-park` |
| 3 | #159 | `migrate/p1s4-web-page-events` | `migrate/p1s4-web-keys` |
| 4 | #160 | `migrate/p1s4-mixer-video` | `migrate/p1s4-web-page-events` |
| 5 | #161 | `migrate/p1s4-4k-crash` | `migrate/p1s4-mixer-video` |
| 6 | #162 | `migrate/p1s4-dock-layouts` | `migrate/p1s4-4k-crash` |
| 7 | #163 | `migrate/p1s4-journey-show` | `migrate/p1s4-dock-layouts` |
| 8 | #164 | `migrate/p1s4-soak` | `migrate/p1s4-journey-show` |
| 9 | #165 | `migrate/p1s4-file-paths` | `migrate/p1s4-soak` |
| 10 | #166 | `migrate/p1s4-package` | `migrate/p1s4-file-paths` |
| 11 | #167 | `migrate/p1s4-window-setup` | `migrate/p1s4-package` |
| 12 | #168 | `migrate/p1s4-export-timeout` | `migrate/p1s4-window-setup` |
| 13 | #169 | `migrate/p1s4-ndi-installer` | `migrate/p1s4-export-timeout` |
| 14 | #170 | `migrate/p1s4-ac-evidence` | `migrate/p1s4-ndi-installer` |
| 15 | #171 | `migrate/p1s4-crash-detect` | `migrate/p1s4-ac-evidence` |
| 16 | #172 | `migrate/p1s4-second-start` | `migrate/p1s4-crash-detect` |
| 17 | #173 | `migrate/p1s4-no-throttle` | `migrate/p1s4-second-start` |
| 18 | #174 | `migrate/p1s4-web-profile` | `migrate/p1s4-no-throttle` |
| 19 | #175 | `migrate/p1s4-settings-error` | `migrate/p1s4-web-profile` |
| 20 | #176 | `migrate/p1s4-review` | `migrate/p1s4-settings-error` |
| 21 | #178 | `fix/owner-feedback-ui` | `migrate/p1s4-review` |
| 22 | #179 | `fix/owner-feedback-pdf` | `fix/owner-feedback-ui` |
| 23 | #180 | `fix/tauri-live-window` | `fix/owner-feedback-ui` |
| 24 | #181 | `fix/tauri-freeze-hold` | `fix/tauri-live-window` |
| 25 | #182 | `fix/tauri-imports-input` | `fix/tauri-freeze-hold` |
| 26 | #183 | `fix/tauri-web-and-copy` | `fix/tauri-imports-input` |
| 27 | #184 | `fix/tauri-display-sinks` | `fix/tauri-web-and-copy` |
| 28 | #186 | `chore/tauri-0.1.2` | `fix/tauri-display-sinks`, with `fix/owner-feedback-pdf` merged in |
| 29 | #188 | `fix/ppt-back-automatic` | `chore/tauri-0.1.2` |
| 30 | #193 | `fix/slide-latency` | `chore/tauri-0.1.2` |
| 31 | #194 | `fix/review-2` | `chore/tauri-0.1.2` |
| 32 | #201 | `chore/tauri-0.1.3` | `fix/slide-latency`, with #188 and #194 merged in |

#180 to #184 fix the findings of the independent review of the Tauri app (F1 to F14). The installer in `REVIEW.md` is built from `chore/tauri-0.1.3`, which holds all of the above.

#165 adds a direct dependency (`webview2-com`, MIT, already built through wry), approved by the owner on 2026-12-23; the PR body says why and what the alternative was. Before #165 no import by dialog or drag-and-drop worked in a normal Tauri run.

## Remaining planned work (small PRs, quiet checks only)

1. The `new-event.mjs` "Target crashed" was a deadlock, fixed in `migrate/p1s4-4k-crash`: nothing that holds the state lock may ask Tauri about screens or windows (`tauri/src-tauri/src/screen.rs`).
2. `journey-show.mjs` runs on Tauri (`node e2e/driver/run-tauri.mjs journey-show`) with a simulated PowerPoint export; its web page matrix needs a real page.
3. The real update engine is skipped: the owner has to pick the feed and the signing key first.
4. Not in scope: Linux, macOS.

## Real-run list (one session, owner agrees first)

Fake output display must sit right of all real displays. No mouse or keyboard input. Nothing else running that uses PowerPoint.

- Imports with the real Windows dialog and a real drag from File Explorer: a PowerPoint, a video, a folder, the Key visual, and a drop on a popped-out Decks panel (#165)
- Browser keys (F5, Ctrl+R, Ctrl+P) with a real keyboard, and the chosen audio devices in the output window (#167)
- Done on the current stack (#144-#146): `node e2e/native-real-engine.mjs --backend=tauri --show-windows` (17 ok), `node e2e/web-engine-real.mjs --backend=tauri --show-windows` (11 ok), `node e2e/editor-real.mjs --backend=tauri --show-windows` (all ok; it activates PowerPoint, which takes focus).
- Still to run for real:
  - Operator window in normal mode next to Electron: size, minimum size, centring, title bar, no flash on start (checked by code and unit tests only)
  - HDMI and OMT windows are never seen on the operator screen while they are created
  - `e2e/web.mjs` (89 auto ACs, needs real pages, cannot pass on the fake helper)
  - PowerPoint decks with video and sound (`docs/test-checklist.md`, "Putar PPT asli")
  - `ShowStage` Z-order raise above the HDMI output window and immediate lower on Freeze / Black / KV / Zoom (#151)
  - Web page sound, Google sign-in, Sign out of all websites, Prepare window preview/Done button, and Interact with real keys and the wheel (#147, #148)
  - Idle web page capture release after 30 s and instant re-acquisition on take/Prepare (#150)
  - Confirm zero `pre-capture of <id> failed` console warnings on real web decks (#149)
  - Edit in PowerPoint while the deck is live, then taken off air (the pending edit applies)
- `npm run test:e2e:all` on Electron stays the owner's check on Windows with PowerPoint and the owner's media.

## Known flaky or failing checks

- `native.mjs` on Tauri failed twice in full local runs ("returns to native on the same slide") and passes alone. The assert now prints the state.
- `preview.mjs` on Tauri failed "Put live puts the previewed slide on air" once in a full local run and passes alone.
- `network.mjs` fails "OMT reports an error without its library" when `resources/omt/win/libomt.dll` is in the worktree (the debug app finds it). Move it away to run the suite.
- `native.mjs`: `ENOENT` once on CI (not reproduced locally). Re-run before digging.
- `popout`, `dock`, `layouts` and `layout` exit 1 on both apps; the failing checks are the same on Electron and Tauri:
  - `popout`: "Dock back puts Notes at its default place".
  - `dock` and `layouts`: the View chip tooltip checks. React Aria drops `aria-description` from a button, so the app never sets it.
  - `dock` on Electron only: "drag allowed: the strip to a full-width bottom row".
  - `layout`: 29 checks (8 px button icon, Program column width, deck row colour and menu button, tab overflow menu).
- `page.evaluate: Target crashed` happens now and then on the first real run right after `npm run build:tauri:e2e`. A second run passes.
- Lint: about 115k pre-existing warnings, 0 errors is the bar.
- CI, Electron `smoke.mjs`: "Next with Cut: no black frame between slides" failed now and then on branches that change nothing in `src/`. A re-run passed.
- `tauri-live` then `smoke` failed once together: the app had restarted itself because its WebView2 browser process ended. Not reproduced in six runs; no crash was logged.
- `cargo test`: `slideshow::editor::tests::several_saves_inside_the_debounce_export_once_the_last_one` failed once in three runs (timing).

## How to run the quiet checks

Quiet means: fakes, off-screen windows, no real PowerPoint, no real page window. Do not run real-window suites unless the owner said so.

- **Screen guard:** every quiet launch (Electron and Tauri) starts `e2e/driver/screen-guard.ps1`, which kills the app and fails the suite if any of its windows is visible on a real display. Quiet pages get no native tooltips (Chromium clamps them back onto the screen).
- **Off-screen windows:** `tao` ignores a builder position that no monitor contains. Never build a window visible at an off-screen position: build it hidden and use `park::show_off_screen`.
- Rust units: `cd tauri/src-tauri && cargo test --features e2e --lib` (188 pass, 1 ignored). Lint one file: `cargo clippy --features e2e --lib --tests` and read only your file's lines (the crate has old warnings). Format only new files: `rustfmt --edition 2024 <file>`; do not run `cargo fmt` on the crate (capture.rs, manager.rs, fake.rs, library.rs, import.rs, lib.rs have old format diffs).
- Tauri e2e: `npm run build:tauri:e2e`, then `node e2e/driver/run-tauri.mjs --no-build <suite> [<suite>...]` (quiet by default). Suites that pass: smoke, native, preview, web-bridge, network, settings, tour, clicker, update, new-event, mixer, media-omt, journey-show, soak, tauri-live, tauri-stream, tauri-busy, tauri-copy (mixer and soak need ffmpeg).
- Pixel parity: `npm run test:e2e:output-pixels` (off-screen Electron vs Tauri HDMI comparison; 0.00 mean diff).
- `E2E_ECHO_STDERR=1` prints the Tauri app's stderr during a run.
- Electron must stay green: `npm run test:e2e:ci` (fake based; this is also the CI gate).
- Repo rules: `npm run check:features`, `npm run typecheck`, `npm test`, `npm run lint` before a push. After a feature change regenerate the matrix with `node scripts/generate-test-matrix.mjs` (the generator file is latin-1).
- Rebuild helpers before judging a bug in a helper: `bash scripts/build-ppt-bridge.sh`, `npm run build:web-bridge`.
- Electron data folders must stay untouched by Tauri runs: Tauri writes only `%APPDATA%\bridgecast-tauri`.
- At the end of each work block: `npm run clean:rust` (it deletes the e2e binary).

## Rules that bite

- Do not touch the old git stashes. Never run a bare `git stash`.
- Commits: `git -c user.name="Gerson Sebastian" -c user.email="sebastiangerson24@gmail.com" commit ...`, no AI attribution lines. Stage only your own files.
- PR body follows `.github/pull_request_template.md` (first line `Related to #n`, end Verification with `Not checked:`).
- Never black, never desktop on any output. Windows meant to be parked off-screen must never land on a visible display; output and capture windows must match Electron 1:1.
- Do not merge. Do not retune the dark palette.
