---
name: bridgecast-workflow
description: Use for any code change in Bridgecast — bug fixes, new features, behavior changes, UI updates, or feature removals. Enforces FEATURES.md verification and the PR template.
---

# Bridgecast Workflow

Follow this order for every code change. Never bypass `npm run check:features`, typecheck, tests, or lint.

## 1. Classify the change

| Change type | Before coding | Required in PR |
|---|---|---|
| Bug fix | Find the affected `FEATURES.md` entry | Failing regression test first; update `Tests` if a new test is added |
| Behavior change / spec deviation | Update spec + `FEATURES.md` first, **get owner approval**, then code | Update entry and add a `Changed` line in the same PR |
| New feature | Worker Brief + new `F-nnn` entry (`Status: active`) | New test referenced by the entry |
| UI only | Find `FEATURES.md` entries on that screen; load `bridgecast-ui` | Light & dark screenshots; screen e2e checks pass |
| Feature removal | **Explicit owner approval** | Mark entry `Status: removed` with `Removed: <date>, approved by owner (...)` |
| Non-behavior (refactor, tooling, docs) | — | CI (`static` and `tauri`, or `static` only for Markdown/`docs/`/`site/`) green; `Features touched: None` |

## 2. Execute in order

1. **Classify** the change using the table above.
2. **Read `FEATURES.md`** for every feature in the files or screens you touch before editing code.
3. **Stop on behavior change or removal**: if the change alters or removes recorded behavior in `FEATURES.md`, stop and get owner approval before coding. Never change or drop recorded behavior silently.
4. **Implement**:
   - Keep changes minimal; preserve `AGENTS.md` invariants (never black, never desktop, neutral Untitled greys).
   - For any `src/renderer/` UI change, load `.claude/skills/bridgecast-ui/SKILL.md`.
5. **Verify** before committing or claiming done:
   - On this PC: `npm run verify:docs`, `npm run typecheck`, `npm run lint`, and `npx vitest run <test files every touched `FEATURES.md` entry names>`.
   - E2E suites those entries name and the full `npm test` run on GitHub Actions; read the result (`bridgecast-qa`, "Where tests run").
   - While you work, push the branch and ask only what you need, about 5 minutes: `gh workflow run quick.yml --ref <branch> -f suite="<suites>" -f app=<tauri|electron>` (`electron` is kept for emergency repairs; see `tauri/README.md`). Repeat until it is right.
   - Only then start the whole gate, once: open the pull request (or mark the draft ready). `ci.yml` runs `static` and `tauri.yml` side by side (or `static` only for Markdown, `docs/` or `site/` changes). A draft starts no gate.
   - One run tells every failure: read all of them before the next push.
   - For UI changes, run the `bridgecast-ui` verification steps (light/dark screenshots + screen e2e).
6. **Update `FEATURES.md`** in the same commit: update `Code` if files moved/deleted, add new `Tests`, and append a `Changed` line for approved behavior changes.
7. **Fill `.github/pull_request_template.md`**:
   - First line: `Fixes #n`, `Part of #n`, or `Related to #n` when an issue applies.
   - List every touched `F-nnn` ID under `## Features touched` (or `None`).
   - End `## Verification` with `Not checked: ...` naming everything you did not run (e.g., Windows-only hardware/installer checks). Never report unverified behavior as done.

## 3. Acceptance criteria format (`docs/features/<area>.md`)

When an area file starts with `<!-- acceptance: required -->`, every entry replaces `Behavior` with `Acceptance`:

```markdown
- Acceptance:
  - AC-005.1 Given a slide is LIVE, when the operator presses B, then the output shows black and the tally reads BLACK. [auto: smoke › "B turns the output black"]
  - AC-005.2 (Windows) Given a web page not Ready, when Black turns off, then it is refused. [manual: test-checklist › "Deck web (browser source)"]
```

- **IDs**: `AC-<feature number>.<n>` (`F-000` uses `AC-000.n`), never reused; removed ACs stay with `(removed <date>, approved by owner)`.
- **Platform**: optional `(Windows)` / `(Linux)` / `(macOS)` prefix only when not all three platforms.
- **Tags** (at least one required per AC):
  - `[auto: <suite> › "<check message>"]` — suite must be in `package.json` `test:e2e:all`.
  - `[auto-blocked: #n]` — required when `auto` points to a suite in `docs/superpowers/plans/README.md` Blocked e2e suites.
  - `[manual: test-checklist › "<## heading>"]` — heading must exist in `docs/test-checklist.md`.
  - `[none]` — unverified test backlog (counted per area by `npm run check:features`).

## 4. Repo conventions (dev, tests, CI, releases, git, subagents)

- **Platforms:** Windows is the shipping platform; development is on Linux.
- **Dev server:** `npm run dev` (electron-vite) passes `--ozone-platform=x11` (on Wayland the app's self-relaunch ends the Electron child that electron-vite watches, leaving a blank window with no dev server).
- **Unit tests & lint:**
  - `npm run typecheck` runs `typecheck:node` and `typecheck:web` (`npm run build` typechecks first).
  - `npm test` runs Vitest (`src/**/*.test.ts(x)` and `scripts/**/*.test.mjs`) in **node environment, no jsdom**. Single file: `npx vitest run <path>`; single test: add `-t "name"`. Extract testable component logic into plain `.ts` modules (e.g., `components/pdf-page.ts`).
  - `npm run lint` (ESLint, cached) / `npm run format` (Prettier: no semicolons, single quotes, width 100). Lint must pass.
- **Data folders:** unpackaged runs (`npm run dev`, E2E without `PPT_SHARE_USER_DATA`) store data in `<appData>/bridgecast-dev`; packaged Electron builds use `<appData>/bridgecast`; Tauri builds use `%APPDATA%\bridgecast-tauri`.
- **CI (`.github/workflows/ci.yml`):** runs on non-draft PRs and `workflow_dispatch` (not push to `main`): `static` (from `quick.yml`) and the Rust app (`tauri.yml`), side by side (or `static` only when a PR touches only Markdown, `docs/` or `site/`). `quick.yml` runs the static checks and named suites by hand (and keeps `electron` for emergency repairs; see `tauri/README.md`). `dock.yml` runs the Rust dock walk on dock PRs, nightly and by hand. `mac.yml` is manual; `nightly.yml` runs the Rust soak on Windows.
- **Per-OS releases:** release from the OS you are on; a version may exist for one OS only. `npm run release:win` (Windows) and `npm run release:linux` (Linux: AppImage, `.deb`, `latest-linux.yml`) publish only that OS's files to `vX.Y.Z` (first OS creates the release, the other uploads into it). The in-app updater picks the newest release carrying its OS feed (`latest.yml` / `latest-linux.yml`, `newestReleaseFor` in `src/shared/update.ts`). Verify with `node scripts/release.mjs --check X.Y.Z [--win|--linux]` (default: this OS; exits non-zero and names the missing files); announce only after it passes.
- **Docs & language:** user-facing copy is English; many specs/plans/notes under `docs/superpowers/` are Indonesian. Specs live in `docs/superpowers/specs/`, plans in `docs/superpowers/plans/` (status table in `README.md`), handoff notes in `docs/superpowers/notes/` (`2026-10-27-roadmap-handoff.md`), and Windows field checks in `docs/test-checklist.md`. Windows-only behavior is often implemented but unverified, and the docs say so.
- **Subagents & docs lookup:** see section 5 for models, worker limits and when to stop. UI tasks load `impeccable` and `bridgecast-ui` and follow `DESIGN.md` / `PRODUCT.md`. Check Context7 docs before using Electron, koffi, pdf.js, Web Audio, `desktopCapturer`, Vitest, or Playwright APIs.
- **Git commits:** use `git -c user.name="Gerson Sebastian" -c user.email="sebastiangerson24@gmail.com" commit ...` with no AI attribution. Stage only your own files; never commit native build output, OMT binaries, or `.superpowers/`.
- **Issue tracker & triage:** GitHub Issues (`CallMeSon/Bridgecast`) via `gh` (`docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`, `docs/agents/domain.md`).

## 5. Owner's working rules

- Claude agents and their subagents use 5.6 models only (Sonnet 5.6, Opus 5.6 for heavy work); no Haiku.
- At most 2 worker agents at once on the owner's PC.
- A bug or finding becomes a GitHub issue.
- After two failed fixes, stop and question the plan.
- No merge into `main` and no release without the owner's yes; green checks are not enough.
- Only UI changes get screenshots in their pull request.
