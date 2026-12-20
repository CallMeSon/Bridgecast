# Tauri migration: handoff (2026-12-21)

Written when the work moved from a Claude worker to an Antigravity worker. Read `test-matrix.md` next to this file for the AC counts (393 auto ACs, 304 passing on Tauri at the last regeneration).

## Open PRs, in stack order

Each PR is based on the one before it. Merge from the bottom up; the owner merges, nobody else.

| PR | Branch | Base | State |
|---|---|---|---|
| #144 | `migrate/p1s3-ppt-engine` | `main` | ready. Real PowerPoint engine over `ppt-bridge`, frame server, session sound, and `slideshow/stage.rs` (live show moves under the output window). Real run: 17/17. |
| #145 | `migrate/p1s3-web-engine` | #144 | ready. Real web-bridge page backend, supervisor, window capture, page sound; first captured frame opens the ready gate; query strings ignored by the frame server. Real run (`e2e/web-engine-real.mjs`): 11/11. |
| #146 | `migrate/p1s3-deck-editor` | #145 | draft, title still says WIP. Edit in PowerPoint, Revert, pending edits. Real run (`e2e/editor-real.mjs`): all ok. Needs: drop "WIP" from the title and mark ready once CI is green. |
| #147 | `migrate/p1s3-interact` | #146 | draft. Interact and page input for the page on air. Opened by mistake just before the stop mail; nothing else is needed from it except CI green. |

The stack was rebased and force-pushed once (after the show placement fix and the web fixes), so CI on #145, #146 and #147 has to be run again on the new heads (`gh workflow run ci.yml --ref <branch>`; `check-windows` first, `check` after). #144 was also pushed again. If a rebase is needed again, use `git rebase --onto <new base> <old base commit> <branch>` from the bottom up, then `git push --force-with-lease` only to these four branches.

## What each PR still needs

- All four: green CI on the current heads. Review by the owner. The real-run results are in a comment on each PR.
- #146: remove "WIP" from the title, mark ready.
- #144: nothing else known. One decision to tell the owner: the show window now opens at the primary display corner at the bottom of the Z order (as Electron does) instead of off-screen, because PowerPoint draws a show wrongly when it opens on no display. It never takes focus.
- The `rust/` folder in the repo root is an untracked audit directory. Never commit it.

## Next planned PRs (small, one each, quiet checks only)

1. Prepare window for web decks (F-033): the Prepare view, Sign out, capture warnings (`webCaptureFailed`, `webHeld` acks), `webOutputs`.
2. Tauri renderer: `WebPrecapture` still tries Electron's tab capture and logs `pre-capture of <id> failed: AbortError: Error starting tab capture` as a warning on every real page. Harmless now (the main process feeds the ready gate), but it should skip the tab capture when the page is served as frames.
3. ShowStage raise above the output window (Electron `raisedDeck`). Not ported on purpose, see the shortcut note in `slideshow/stage.rs`. Pure helpers `nativeSource` and `raisedDeck` in `placement.ts` are candidates for the rust-anything gate.
4. Release pages' capture after a while (`shortcut` note in `web/output.rs`): a page keeps its capture running while it is open.
5. `new-event.mjs` crashes the renderer on a 4K event (flaky, see below).
6. The real update engine is skipped: the owner has to pick the feed and the signing key first.
7. Not in scope: Linux, macOS.

## Real-run list (one session, owner agrees first)

Fake output display must sit right of all real displays. No mouse or keyboard input. Nothing else running that uses PowerPoint.

- Done on the current stack: `node e2e/native-real-engine.mjs --backend=tauri --show-windows` (17 ok), `node e2e/web-engine-real.mjs --backend=tauri --show-windows` (11 ok), `node e2e/editor-real.mjs --backend=tauri --show-windows` (all ok; it activates PowerPoint, which takes focus).
- Still to run for real: `e2e/web.mjs` (89 auto ACs, needs real pages, cannot pass on the fake helper); PowerPoint decks with video and sound (`docs/test-checklist.md`, "Putar PPT asli"); the page's sound; Google sign-in; Interact with real keys and the wheel; Edit in PowerPoint while the deck is live, then taken off air (the pending edit applies).
- `npm run test:e2e:all` on Electron stays the owner's check on Windows with PowerPoint and the owner's media.

## Known flaky or failing checks

- `native.mjs`: `ENOENT` once on CI (not reproduced locally). Re-run before digging.
- `new-event.mjs` on Tauri: the renderer crashes on a 4K event. Exclude it from Tauri runs.
- `popout` on Tauri exits 1 from one pre-existing failing check.
- `page.evaluate: Target crashed` happens now and then on the first real run right after `npm run build:tauri:e2e`. A second run passes.
- Lint: about 115k pre-existing warnings, 0 errors is the bar.

## How to run the quiet checks

Quiet means: fakes, off-screen windows, no real PowerPoint, no real page window. Do not run real-window suites unless the owner said so.

- Rust units: `cd tauri/src-tauri && cargo test --features e2e --lib` (131 pass, 1 ignored). Lint one file: `cargo clippy --features e2e --lib --tests` and read only your file's lines (the crate has old warnings). Format only new files: `rustfmt --edition 2024 <file>`; do not run `cargo fmt` on the crate (capture.rs, manager.rs, fake.rs, library.rs, import.rs, lib.rs have old format diffs).
- Tauri e2e: `npm run build:tauri:e2e`, then `node e2e/driver/run-tauri.mjs --no-build <suite> [<suite>...]` (quiet by default). Suites that pass: smoke, native, preview, web-bridge, network, settings, tour, clicker, update.
- `E2E_ECHO_STDERR=1` prints the Tauri app's stderr during a run.
- Electron must stay green: `npm run test:e2e:ci` (fake based; this is also the CI gate).
- Repo rules: `npm run check:features`, `npm run typecheck`, `npm test`, `npm run lint` before a push. After a feature change regenerate the matrix with `node scripts/generate-test-matrix.mjs` (the generator file is latin-1).
- Rebuild helpers before judging a bug in a helper: `bash scripts/build-ppt-bridge.sh`, `npm run build:web-bridge`.
- Electron data folders must stay untouched by Tauri runs: Tauri writes only `%APPDATA%\bridgecast-tauri`.
- At the end of each work block: `npm run clean:rust` (it deletes the e2e binary).

## Rules that bite

- Do not touch the old git stashes. Never run a bare `git stash`.
- Commits: `git -c user.name="Gerson Sebastian" -c user.email="sebastiangerson24@gmail.com" commit ...`, no Claude attribution lines. Stage only your own files.
- PR body follows `.github/pull_request_template.md` (first line `Related to #n`, end Verification with `Not checked:`).
- Never black, never desktop on any output. Windows meant to be parked off-screen must never land on a visible display; output and capture windows must match Electron 1:1.
- Do not merge. Do not retune the dark palette.
