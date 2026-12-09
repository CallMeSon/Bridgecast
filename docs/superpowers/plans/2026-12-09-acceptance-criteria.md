# Acceptance Criteria, Journey Test, Docs Cleanup Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every Bridgecast feature has machine-checked, numbered acceptance criteria in per-area files, a show journey test proves clean output with real media, and stale docs are gone.

**Architecture:** `FEATURES.md` becomes an index over `docs/features/<area>.md`; `scripts/check-features.mjs` validates both and the AC tags. A new e2e journey drives the operator window and inspects the output windows. Docs not referenced by any living doc are deleted last.

**Tech Stack:** Node 22 `.mjs` scripts, Vitest (node env), Playwright library driving Electron (`e2e/*.mjs`), GitHub Actions `ubuntu-latest` with xvfb + openbox.

**Spec:** `docs/superpowers/specs/2026-12-09-acceptance-criteria-design.md` (approved by owner 2026-12-09). Read it with this plan.

## Global Constraints

- Writers: Antigravity (`--agent antigravity`) or OpenCode (`--agent opencode2`); a Claude verifier checks each task; Architect merges only on owner approval.
- Branch from latest `origin/main`; one PR per task below; PR template; `Part of` the acceptance work.
- No new npm dependencies. No product behaviour changes (AC describe the code).
- Code is the source of truth, except "Never on screen" and show safety: differences go to the owner, not into an AC.
- AC ID regex `AC-\d{3}\.\d+`; global rules are `F-000` / `AC-000.n`.
- Tags: `[auto: <e2e file> › "<check message>"]` only for suites in `test:e2e:all`; `[auto-blocked: #n]`; `[manual: test-checklist › "<## heading>"]`; `[none]`.
- Area files: `show-control.md`, `output.md`, `sound.md`, `decks.md`, `web-decks.md`, `events.md`, `workspace.md`, `clicker.md`, `never-on-screen.md` under `docs/features/`.
- Opt-in line `<!-- acceptance: required -->` as the first line of an area file.
- Real media folder: env `BRIDGECAST_TEST_MEDIA` (owner's folder `C:/bridgecast-test-media`), files `PPT test.pptx`, `PDF test.pdf`, `Video Test.mp4`, `KV test.jpg`.
- Commit identity `git -c user.name="Gerson Sebastian" -c user.email="sebastiangerson24@gmail.com" commit`; no AI attribution.

## Review Focus

1. An area file opted in with one entry still on `Behavior`: checker must fail naming the entry (Task 1 test).
2. An `auto` tag pointing at a BLOCKED suite (e.g. `e2e/media.mjs`): checker must fail and suggest `auto-blocked` (Task 1 test).
3. Real-media folder missing one file: journey fails naming the file and folder, not a timeout (Task 2 test).
4. A video deck on air when Black toggles off: output shows the same frame, no replay, no controls (Task 2 journey step).
5. A doc deleted in cleanup but still linked from a skill or `AGENTS.md`: `check:features` or a link check must fail (Task 5 step).

---

### Task 1: Area files and checker (PR A)

**Files:**
- Create: `docs/features/*.md` (9 files), with today's entries moved verbatim (`Behavior` kept), `docs/features/never-on-screen.md` with entry `F-000 Never on screen` (Behavior = the PRD "Never on screen" list plus: no cursor on output windows, no slider/video controls/UI elements on output)
- Modify: `FEATURES.md` (index table `| ID | Title | Status | Area file |`), `scripts/check-features.mjs`, `scripts/check-features.test.mjs`, fixtures, `.claude/skills/bridgecast-workflow/SKILL.md` (AC format section)

**Interfaces:**
- Produces: `checkFeatures(rootDir)` reads `FEATURES.md` index + every file it lists; new `Feature.acceptance: { id: string, text: string, tags: Tag[], platform: string | null }[]`; `Tag = { kind: 'auto' | 'auto-blocked' | 'manual' | 'none', ref: string | null }`; CLI also prints `acceptance: <area> <n> AC, <k> [none]` per area.

- [ ] **Step 1:** Failing tests in `scripts/check-features.test.mjs`: `index lists a missing area file`; `entry in area file not in index`; `duplicate AC id`; `malformed AC id`; `AC without tag`; `auto tag on suite not in test:e2e:all fails and suggests auto-blocked`; `auto tag check message missing`; `opted-in area entry with Behavior fails`; `opted-in area entry without Acceptance fails`; `not opted-in area allows Behavior`; `F-000 accepted with AC-000.n`; `prints [none] count per area`.
- [ ] **Step 2:** Run `npx vitest run scripts/check-features.test.mjs` → new tests FAIL.
- [ ] **Step 3:** Implement in `scripts/check-features.mjs`; read `package.json` `scripts["test:e2e:all"]` to know required suites.
- [ ] **Step 4:** Split entries into area files (mapping per spec 4.1), write index, add F-000. `npm run check:features` → exit 0; `npm test` → pass.
- [ ] **Step 5:** Skill: AC format and tags section (≤ 30 lines). Commit; PR; `check` green.

### Task 2: Show journey test (PR B, parallel with Task 1)

**Files:**
- Create: `e2e/journey-show.mjs`, small fixtures if needed (`fixtures/journey/clip.mp4` < 2 MB H.264, `fixtures/journey/kv.jpg` < 500 KB)
- Modify: `package.json` (`test:e2e:journey`, `test:e2e:real-media` = journey with `BRIDGECAST_TEST_MEDIA`; add `journey-show.mjs` to `test:e2e:all`), `.github/workflows/ci.yml` (apt `ffmpeg`, `libreoffice-impress`, `python3-uno`, fonts from README), `docs/test-checklist.md` (section "Journey with real media (before every release)")

- [ ] **Step 1:** Media resolver: with `BRIDGECAST_TEST_MEDIA` unset use fixtures; set → require the four files, else fail with `missing <file> in <folder>` (check message `"real media folder has all four files"`).
- [ ] **Step 2:** Journey steps exactly as spec 4.5, one `check(...)` per step with a literal message, e.g. `"journey: B turns the output black"`, `"journey: Black off returns the same video frame without replay"`.
- [ ] **Step 3:** After every step on each output window (HDMI and offscreen network renderer): state dump shows expected deck/slide/state; ≥ 5% sampled pixels not black (except during BLACK); computed `cursor` is `none`; no `video[controls]`, `input`, `button`, `[role=slider]` visible.
- [ ] **Step 3b:** Canvas and fit matrix exactly as spec 4.5b: set canvas through the same IPC the Canvas chip uses, set Deck display mode through the deck menu path, measure the slide rect against the canvas on each output (bars, cover, stretch by rect and aspect), web page `innerWidth/innerHeight` and frame size per canvas, media-query fixture page `fixtures/web/canvas.html` (layout A below 2000 px wide, B above). One literal check message per combination, e.g. `"matrix: 2520x1080 pdf fill covers without bars"`.
- [ ] **Step 4:** Run `xvfb-run -a -s '-screen 0 3840x2160x24' npm run test:e2e:journey` locally → pass; run `npm run test:e2e:real-media` on this Windows PC with the owner's folder → pass, paste the summary in the PR.
- [ ] **Step 5:** If CI exceeds 30 min with PPT, drop PPT from the CI path only and say so. Commit; PR; `check` green.

### Task 3: AC for `never-on-screen.md` and `show-control.md` (PR C, after Task 1)

- [ ] **Step 1:** Writer drafts AC per spec 4.2 for every entry in the two files from code (`src/`), tests (`e2e/`, `*.test.ts`) and `PRODUCT.md`; removes `Behavior`; adds the opt-in line. Every AC tagged; journey checks from Task 2 may be referenced once merged.
- [ ] **Step 2:** Writer lists, in the PR body, every place where code differs from `PRODUCT.md` "Never on screen" or show safety (no AC written for those) under "Owner decisions needed".
- [ ] **Step 3:** Claude verifier: each AC checked against the cited code/test; wrong ones fixed; verification note in the PR.
- [ ] **Step 4:** `npm run check:features` → exit 0. Architect brings "Owner decisions needed" to the owner; owner approves the area.

### Task 4: AC for remaining areas (PRs D to J, parallel, after Task 1)

- [ ] One PR per area: `output`, `sound`, `decks`, `web-decks`, `events`, `workspace`, `clicker`, same steps as Task 3. Two writers at a time, disjoint areas.

### Task 5: Docs cleanup (PR K, last)

- [ ] **Step 1:** List every file under `docs/superpowers/{notes,plans,specs}/` and every reference to it from `FEATURES.md`, `docs/features/`, `PRODUCT.md`, `AGENTS.md`, `DESIGN.md`, `.claude/skills/`, `docs/superpowers/plans/README.md` (live rows) and open plans (`2026-12-07-ui-v2`, `2026-12-08-dev-workflow`, this plan).
- [ ] **Step 2:** Delete every unreferenced file; PR table: file, one-line reason (handoff, todo, cancelled, spike folded into spec, finished plan).
- [ ] **Step 3:** `grep -rn "docs/superpowers/" --include=*.md .` shows no link to a deleted file; `npm run check:features` → exit 0. `.impeccable/` and root images: list only, do not delete.
- [ ] **Step 4:** Commit; PR; `check` green.
