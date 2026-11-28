# Handoff: Audio Mixer + dockable layout (2026-11-29)

Branch: `feat/audio-mixer-layout` (from `main` 0807afd). Not pushed.

## Where things are

| Piece | State |
|---|---|
| Spec: Audio Mixer | `docs/superpowers/specs/2026-11-28-audio-mixer-design.md`, approved |
| Spec: dockable layout (dockview) | `docs/superpowers/specs/2026-11-28-dockable-layout-design.md`, approved |
| Plan: Audio Mixer (10 tasks) | `docs/superpowers/plans/2026-11-28-audio-mixer.md`: **all 10 tasks done and reviewed** (commits ef1ecd6..9bd6344) |
| Final whole-branch review (audio) | Done (opus): "ready with fixes" |
| Final fix wave (audio) | **In progress or interrupted**: see below |
| Plan: dockable layout (10 tasks) | `docs/superpowers/plans/2026-11-28-dockable-layout.md`: written, **not started** |

## Execution ledger (read this first when resuming)

`.superpowers/sdd/2026-11-28-audio-mixer/` (gitignored, on disk only):
- `progress.md`: pre-flight rulings F1-F9, every task's commits and reviews, deferred minors, parked findings and controller rulings.
- `final-fixes.md`: the fix-wave list with rulings (what to fix and why).
- `final-fixes-report.md`: the fix implementer's report, if it got that far.
- `shots/`: mixer screenshots (dark, light, clip, narrow).

## Resume steps

1. `git log --oneline 9bd6344..HEAD` shows which fix-wave commits landed.
2. Compare them with `final-fixes.md`, items 1, 2, 3, 4, 5, 8 and 11. Item 1 is critical: the strip ⚙ must never change Program (it used to dispatch `selectDeck`).
3. Dispatch one implementer (sonnet, medium) for the items still open. Then dispatch one scoped re-review of the fix range (superpowers:subagent-driven-development, `references/final-review.md`).
4. Run the e2e suites: `npx vitest run` (9 known Windows baseline failures in libreoffice-engine, chrome-signin, host-rules, linux-browser), `npm run typecheck`, `npx electron-vite build && node e2e/mixer.mjs`, `node e2e/smoke.mjs`, `node e2e/settings.mjs`, `npm run test:e2e:network`, `npm run test:e2e:media` (ffmpeg is installed).
5. Finish the audio plan with superpowers:finishing-a-development-branch. List every `Ruling:` line from `progress.md` for the user.
6. Start the dockable layout plan with superpowers:subagent-driven-development, using a new workspace via `scripts/sdd-workspace`. The audio plan must be finished first, because layout Task 10 moves `AudioMixer` into a dockview panel.

## Working agreements with the user

- The main session is the orchestrator. It leads subagents, brainstorms and plans; it does no hands-on coding.
- Implementers and reviewers run on sonnet with medium effort. Escalate to opus when stuck. The final whole-branch review runs on opus.
- Never use `git stash` (an implementer once popped an old stash; the leftover `.commandcode/taste/taste.md` is gitignored and harmless, and `stash@{0}`/`stash@{1}` are intact).
- Commits use `git -c user.name="Gerson Sebastian" -c user.email=... commit`, with no Claude attribution.

## Parked items to tell the user

- `limiterFailed` is read during render and reflects the operator window only. This is rare.
- In the Web Audio fallback path there is no boost and no note. That path is an emergency path.
- A master fader save that main refuses leaves the refused value on screen.
- CLIP does not latch while the Audio tab is hidden (ruling F4). A latch kept in `OutputAudio` would be a follow-up.
