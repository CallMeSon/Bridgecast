Task: finish the Audio Mixer branch of Bridgecast so it can merge into `CallMeSon/dev`.

Workspace: C:\ppt-share, branch `feat/audio-mixer-layout` (from main 0807afd, not pushed). Read CLAUDE.md, then docs/superpowers/notes/2026-11-29-audio-mixer-layout-handoff.md, then the ledger `.superpowers/sdd/2026-11-28-audio-mixer/` (progress.md, final-fixes.md, final-fixes-report.md). Never use `git stash`.

Steps:
1. Compare commit 35b984a (the fix wave) with final-fixes.md items 1, 2, 3, 4, 5, 8 and 11 and with final-fixes-report.md. Item 1 is critical: the mixer strip gear must never change Program (it used to dispatch `selectDeck`). Fix any item still open (small, focused commits).
2. Scoped re-review of the fix range 9bd6344..HEAD against final-fixes.md and the spec docs/superpowers/specs/2026-11-28-audio-mixer-design.md, following `rereview-rules.md` in the ledger. Fix real findings.
3. Merge `CallMeSon/dev` into `feat/audio-mixer-layout` (dev is 34+ commits ahead: perf pass, exclusive clicker, Windows vitest fixes). Resolve conflicts keeping both behaviours; dev's perf changes (renderer idle work, OutputAudio, setLive/setMuted only on change) must survive. Do not retune the dark palette.
4. Gates after the merge, report each with pass/fail counts: `npm run typecheck`, `npx vitest run`, `npm run lint` (known errors: program.test.ts:823, test/integration/libreoffice.test.ts:33), `npx electron-vite build && node e2e/mixer.mjs`, `node e2e/smoke.mjs`, `node e2e/settings.mjs`, `npm run test:e2e:network`, `npm run test:e2e:media`, `npm run test:e2e:layout`. Another worker may run a soak on this machine: never run two Electron e2e at once with it if free memory is under 4 GB; wait and retry.
5. List every `Ruling:` line from progress.md and the parked items from the handoff note in your report, for the user.

If a problem resists after one solid attempt (merge conflicts you cannot reason about, a failing e2e whose cause you cannot find), stop and report "stuck" with details; the coordinator will move it to a stronger model.

Do not push and do not merge into dev yourself. Commit with `git -c user.name="Gerson Sebastian" -c user.email="sebastiangerson24@gmail.com" commit ...`, no Claude/AI attribution trailer. Do not commit `.superpowers/`, native build output or OMT binaries.

Deliverable: commits on feat/audio-mixer-layout (fixes + merge of dev) and a report: fix-wave status per item, re-review findings and fixes, gate results, Ruling lines, parked items.
