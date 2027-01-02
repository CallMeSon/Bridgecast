# AGENTS.md

Bridgecast is an Electron + React + TypeScript live-event operator console (with a Tauri 2 / Rust migration in `tauri/`). One operator window drives a fullscreen "Program" output (HDMI) and optional LAN outputs (OMT, NDI). User-facing copy is English; many notes under `docs/superpowers/` are Indonesian.

## Non-negotiable rules

1. **Read `FEATURES.md` before editing.** Changing or removing recorded behavior requires **owner approval first**, and `FEATURES.md` must be updated in the same PR.
2. **Never hand-edit generated files** (enforced by `.claude/settings.json` / `scripts/agent-hook.mjs`):
   - `docs/migration/test-matrix.md` -> `node scripts/generate-test-matrix.mjs`
   - `site/landing/bridgecast-landing.html` -> `python3 -I site/landing/build-standalone.py`
   - `docs/ui/reference/ds2/canvas/project/*.dc.html` & `tokens.css` -> DS2 Python generators (`ds2/` is read-only)
   - `package-lock.json` / `Cargo.lock` -> `npm install` / `cargo`
3. **Target shell & data safety:** New work goes into the Rust app (`tauri/`); see [`tauri/README.md`](tauri/README.md) for the Electron 0.6.1 freeze policy. `ci.yml` runs `static` and the Rust app (`tauri.yml`) on pull requests. Tauri writes only to `%APPDATA%\bridgecast-tauri` (never `%APPDATA%\bridgecast`).
4. **Live-show safety:** **Never black, never desktop** on any output (fall back to the slide PNG or hold the last good frame). **Never kill an unowned `POWERPNT.EXE`**, and never auto-kill a hung `POWERPNT.EXE` even if Bridgecast launched it.
5. **Neutrals are Untitled's (owner, 2026-12-23):** the neutral tokens in `src/renderer/src/styles/tokens.css` point at the Untitled roles in `untitled-theme.css`. No slightly blue greys (`neutral-colours.test.ts` fails on one). `PANEL.dark` in `appearance.ts` must equal the dark `--panel`. Never retune the palette without the owner's yes.
6. **Git hygiene:** commit with `git -c user.name="Gerson Sebastian" -c user.email="sebastiangerson24@gmail.com" commit ...`, no AI attribution, stage only your own files, never commit native build output, OMT binaries, or `.superpowers/`.
7. **Verify before completion:** run the light checks below before pushing; every test referenced by touched `FEATURES.md` entries must pass before claiming done. E2E suites, Tauri builds and full test runs happen on GitHub Actions, not on the owner's PC (`bridgecast-qa`, "Where tests run").

## Routing table

| If touching… | Read first |
| --- | --- |
| Any code change, PR, release, CI, git, or `FEATURES.md` | [`.claude/skills/bridgecast-workflow/SKILL.md`](.claude/skills/bridgecast-workflow/SKILL.md) + `PRODUCT.md` |
| UI in `src/renderer/` (components, tokens, icons, layout) | [`.claude/skills/bridgecast-ui/SKILL.md`](.claude/skills/bridgecast-ui/SKILL.md) + `DESIGN.md` |
| Visual / pixel QA (DS2, gallery, HDMI pixel parity) | [`.claude/skills/bridgecast-visual-qa/SKILL.md`](.claude/skills/bridgecast-visual-qa/SKILL.md) |
| E2E tests, Electron/Tauri drivers, console guard | [`.claude/skills/bridgecast-qa/SKILL.md`](.claude/skills/bridgecast-qa/SKILL.md) |
| Electron vs Tauri parity, IPC, updater, `tauri/` | [`.claude/skills/bridgecast-migration/SKILL.md`](.claude/skills/bridgecast-migration/SKILL.md) + `docs/ipc.md` + `docs/migration/HANDOFF.md` |
| Native helpers (`native/*`: C#, Swift, Python, Node) | [`.claude/skills/bridgecast-native-bridges/SKILL.md`](.claude/skills/bridgecast-native-bridges/SKILL.md) |
| Codebase navigation / module lookup | [`docs/code-map.md`](docs/code-map.md) |
| GitHub Issues / triage / domain terms | `docs/agents/issue-tracker.md`, `triage-labels.md`, `domain.md` |

## Standard verification commands

- `npm run verify:docs` — validates `FEATURES.md` (`check:features`) and `docs/code-map.md` (`check:code-map`)
- `npm run typecheck` — `typecheck:node` + `typecheck:web`
- `npx vitest run <files>` — Vitest unit tests (node env, no jsdom); the full `npm test` runs on CI
- `npm run lint` — ESLint (cached; 0 errors required)
- E2E / Tauri / Rust / native self-tests (CI or an owner-approved run) — see `bridgecast-qa`, `bridgecast-migration`, `bridgecast-native-bridges`, or delegate to `.claude/agents/qa-runner.md` / `.claude/agents/parity-reviewer.md`.
