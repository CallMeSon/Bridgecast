# Tauri migration: handoff (2026-12-21)

Updated after completing the four planned PRs from the previous handoff (#148-#151) and confirming green CI across #144-#147. Read `test-matrix.md` next to this file for the AC counts (393 auto ACs, 304 passing on Tauri at the last regeneration).

## Open PRs, in stack order

Each PR is based on the one before it. Merge from the bottom up; the owner merges, nobody else.

| PR | Branch | Base | State |
|---|---|---|---|
| #144 | `migrate/p1s3-ppt-engine` | `main` | ready, CI green (`check-windows` + `check`). Real PowerPoint engine over `ppt-bridge`, frame server, session sound, and `slideshow/stage.rs`. Real run: 17/17. |
| #145 | `migrate/p1s3-web-engine` | #144 | ready, CI green (`check-windows` + `check`). Real web-bridge page backend, supervisor, window capture, page sound; first captured frame opens the ready gate; query strings ignored by the frame server. Real run (`e2e/web-engine-real.mjs`): 11/11. |
| #146 | `migrate/p1s3-deck-editor` | #145 | ready, CI green (`check-windows` + `check`). Edit in PowerPoint, Revert, pending edits. Real run (`e2e/editor-real.mjs`): all ok. |
| #147 | `migrate/p1s3-interact` | #146 | ready, CI green (`check-windows` + `check`). Interact and page input for the web page on air. |
| #148 | `migrate/p1s3-web-prepare` | #147 | ready, CI dispatched. `web-host-rules-rs` (`rust-anything` gate: 2005/2005 + 647 held-out), Prepare window (`web/prepare.rs`), Sign out (`web_sign_out`), `web_outputs` + `web:outputs`, capture warnings (`web_capture_failed` / `web_capture_warnings`), `web_ended`, `HeldAcks` (`web_held`), owner-scoped Interact release on Prepare close/reload. Quiet `web-bridge`: 22/22 on both Tauri and Electron; `network`: 65/65 on Tauri. |
| #149 | `migrate/p1s3-web-precapture` | #148 | ready, CI dispatched. No-op `TauriWebPrecapture.tsx` override in `tauri/vite.config.ts` so Tauri never attempts Electron tab capture (`AbortError: Error starting tab capture`); Electron untouched. |
| #150 | `migrate/p1s3-web-idle-capture` | #149 | ready, CI dispatched. `FrameHub` client tracking + idle capture reaper (`release_idle` / `start_idle_reaper`) releasing unused web page WGC captures after 30 s and restarting on demand. |
| #151 | `migrate/p1s3-show-stage-raise` | #150 | ready, CI dispatched. `placement-rs` (`rust-anything` gate: 200/200 + 45 held-out), Win32 `place_below` / `bring_topmost`, `raised_deck` + `ShowStage` raise/lower with 300 ms `RAISE_DELAY` and `output_settled` wiring. Quiet `native`: 61/61 on Tauri; `output-pixels`: 0.00 mean diff vs Electron. |

If a rebase is needed, use `git rebase --onto <new base> <old base commit> <branch>` from the bottom up, then `git push --force-with-lease` only to these branches, and trigger CI with `gh workflow run ci.yml --ref <branch>`.

## What each PR still needs

- #144-#147: owner review and merge (CI is already green on all four heads; #146 had "WIP" removed and #146/#147 were marked ready).
- #148-#151: wait for CI (`check-windows` + `check`) on the dispatched runs and owner review.
- #144 note for the owner: the show window now opens at the primary display corner at the bottom of the Z order (as Electron does) instead of off-screen, because PowerPoint draws a show wrongly when it opens on no display. It never takes focus.
- The `rust/` folder in the repo root is an untracked audit directory. Never commit it.

## Remaining planned work (small PRs, quiet checks only)

1. Investigate `new-event.mjs` renderer crash on a 4K event on Tauri (flaky, ~1 in 3 runs).
2. Move remaining blocked / Electron-only quiet suites onto `e2e/driver/` where applicable (`layout.mjs`, `layouts.mjs`, `dock.mjs`, `mixer.mjs`), fixing any Tauri gaps discovered.
3. The real update engine is skipped: the owner has to pick the feed and the signing key first.
4. Not in scope: Linux, macOS.

## Real-run list (one session, owner agrees first)

Fake output display must sit right of all real displays. No mouse or keyboard input. Nothing else running that uses PowerPoint.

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

- `native.mjs`: `ENOENT` once on CI (not reproduced locally). Re-run before digging.
- `new-event.mjs` on Tauri: the renderer crashes on a 4K event. Exclude it from Tauri runs.
- `popout` on Tauri exits 1 from one pre-existing failing check.
- `page.evaluate: Target crashed` happens now and then on the first real run right after `npm run build:tauri:e2e`. A second run passes.
- Lint: about 115k pre-existing warnings, 0 errors is the bar.

## How to run the quiet checks

Quiet means: fakes, off-screen windows, no real PowerPoint, no real page window. Do not run real-window suites unless the owner said so.

- **Screen guard:** every quiet launch (Electron and Tauri) starts `e2e/driver/screen-guard.ps1`, which kills the app and fails the suite if any of its windows is visible on a real display. Quiet pages get no native tooltips (Chromium clamps them back onto the screen).
- **Off-screen windows:** `tao` ignores a builder position that no monitor contains. Never build a window visible at an off-screen position: build it hidden and use `park::show_off_screen`.
- Rust units: `cd tauri/src-tauri && cargo test --features e2e --lib` (140 pass, 1 ignored). Lint one file: `cargo clippy --features e2e --lib --tests` and read only your file's lines (the crate has old warnings). Format only new files: `rustfmt --edition 2024 <file>`; do not run `cargo fmt` on the crate (capture.rs, manager.rs, fake.rs, library.rs, import.rs, lib.rs have old format diffs).
- Tauri e2e: `npm run build:tauri:e2e`, then `node e2e/driver/run-tauri.mjs --no-build <suite> [<suite>...]` (quiet by default). Suites that pass: smoke, native, preview, web-bridge, network, settings, tour, clicker, update.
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
