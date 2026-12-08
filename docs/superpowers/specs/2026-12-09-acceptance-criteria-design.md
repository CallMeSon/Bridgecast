# Acceptance criteria per feature, real-media journey, docs cleanup

Date: 2026-12-09. Status: draft for owner approval. Decisions in this doc come from the owner unless
marked "Architect's call".

## 1. Intent

Agents mark tasks done without knowing how to prove them, and bugs reach users. Each feature in
`FEATURES.md` today has free-text "Behavior" bullets (for example F-001: "Black shows a toast with
Undo for a few seconds"): not measurable, no IDs, not tied to tests. The owner wants every feature
to have explicit acceptance criteria an AI agent can read and verify, a test that runs the app with
real files the way a show does, and old docs removed so agents stop reading stale guidance.

## 2. Goals, non-goals, anti-goals

Goals:
1. Every feature has numbered acceptance criteria (AC) at level C: main behaviour, edge and
   failure cases, platform, and how each AC is verified.
2. The inventory is split per area so an agent reads only what it touches.
3. A journey test imports PPT, PDF, video, image and KV and drives the show from the operator
   window, proving the output stays clean.
4. Docs that no feature, PRD or plan refers to are deleted.

Non-goals: changing product behaviour (AC describe what the code does); new features; visual
regression (phase 4b, after the Untitled UI migration); fixing BLOCKED e2e suites.

Anti-goals: AC that no machine checks (they rot); AC that invent behaviour the code does not have;
deleting a doc something still links to.

## 3. Decisions

| Decision | Choice | By |
|---|---|---|
| Depth | Level C: ID, condition, action, measurable result, edge/failure, platform, verification tag | owner |
| Source of truth | The code, except anything in the PRD "Never on screen" list or show safety: those differences go to the owner | owner |
| Who drafts | Approach B: Antigravity/OpenCode draft per area in parallel; a Claude verifier checks each AC against code and tests; Architect collects only Never-on-screen or ambiguous questions; owner approves per area | owner |
| Real files | Local folder `C:/bridgecast-test-media` (owner moves the files there); CI runs the same journey with the small fixtures in `fixtures/` | owner |
| Stale docs | Deleted (git history keeps them), listed in the PR | owner |

## 4. Design

### 4.1 Per-area files

`docs/features/<area>.md`, one per area; `FEATURES.md` becomes an index table (ID, title, status,
area file). Areas (Architect's call, from today's 48 entries):

| File | Features |
|---|---|
| `show-control.md` | transport bar, tally, Next/Prev, Freeze, Black, KV, deck jumps, sections, auto advance, Off air, Up next/strip, errors |
| `output.md` | HDMI, canvas, Fit/Fill/Stretch, OMT, NDI, program zoom, HDMI desktop guard |
| `sound.md` | deck/master volume, devices and routes, mixer and meter |
| `decks.md` | import and library, deck menu/order, video, image, Native PowerPoint, fallback, Edit in PowerPoint, Vector/Still, macOS, Linux |
| `web-decks.md` | web decks, HOLD, Prepare and Interact, WebView2 |
| `events.md` | events and tabs, Home, New event (plus rename/delete when built) |
| `workspace.md` | Settings, dock, presets, pop-outs, tour, auto-update |
| `clicker.md` | background keys, exclusive keys, clicker chip |
| `never-on-screen.md` | the global output rules (4.3) |

Each entry keeps today's fields (Status, Area, Code, Tests, Manual, Spec, Changed) and replaces
"Behavior" with "Acceptance".

### 4.2 AC format

```markdown
- Acceptance:
  - AC-005.1 Given a slide is LIVE, when the operator presses B, then the output shows black and the
    tally reads BLACK. [auto: smoke › "B turns the output black"]
  - AC-005.2 Given BLACK, when the operator presses B again, then the same slide returns and a video
    slide does not replay. [auto: media › "black off keeps the video frame"] [auto-blocked: #14]
  - AC-005.3 Given Black was pressed from the button, then an Undo toast shows for 5 s. [none]
  - AC-005.4 (Windows) Given a web page that is not Ready, when Black is turned off, then it is
    refused with "Web page not ready". [manual: test-checklist › "Deck web (browser source)"]
```

- ID `AC-<feature number>.<n>`, never reused; a removed AC stays with `(removed <date>, approved by owner)`.
- One behaviour per AC; measurable values (seconds, exact UI text, tally state). Values come from the
  code; when the code has no fixed value the AC says so.
- Platform prefix only when not all three platforms.
- Tags: `[auto: <file> › "<check message>"]`, `[auto-blocked: #issue]`, `[manual: test-checklist › "<heading>"]`,
  `[none]`. `[none]` ACs are the test backlog.

### 4.3 Never-on-screen AC (global)

`docs/features/never-on-screen.md` holds AC-000.n that every output must meet, owner's rules:
no desktop; no black flash between slides; no wrong deck; no error page; never on the operator's
display; **no mouse cursor on the output window; no slider, video controls or any other UI element
on the output** (only content); network outputs carry the same picture. Each is verified on the
HDMI window and the offscreen network renderer.

### 4.4 Checker

`scripts/check-features.mjs` reads the index and every area file and also fails when: an AC ID is
duplicated or malformed; an AC has no tag; an `auto` tag's check message is not in that e2e file;
a `manual` heading is missing. Whether an `auto-blocked` issue is still open is not checked (the
checker has no network; Architect's call). Existing rules stay.

### 4.5 Journey test

`e2e/journey-show.mjs`, in the required CI run, with media from `fixtures/` (small) by default and
from `BRIDGECAST_TEST_MEDIA=C:/bridgecast-test-media` when set (`npm run test:e2e:real-media`).
Expected files in that folder: `PPT test.pptx`, `PDF test.pdf`, `Video Test.mp4`, `KV test.jpg`
(also used as the image deck). Steps: new event; import the four media; set KV; take slide 1;
Next/Prev; Freeze, move preview, unfreeze; Black and Black off; KV and KV off; jump deck (D) into
video and image decks; Off air. After each step: tally state, the output frame is content (not
black, not desktop) and the never-on-screen AC 4.3 hold on the output window (computed
`cursor: none`, no `video[controls]`, no `input`, `button` or slider elements, no visible operator
UI). Real-media runs are required before every release and by the Claude verifier on this PC;
Native PowerPoint playback stays a manual Windows check.

### 4.5b Canvas and fit matrix (added by owner 2026-12-09)

What the code does today (source of truth): every non-web deck (PPT, PDF, video, image) has a
per-deck Fit / Fill / Stretch (`DeckFit` in `src/shared/canvas.ts`, CSS contain / cover / fill),
for any canvas, custom or preset. A web deck has no fit mode: its page viewport is the canvas size
(both page backends resize the page to the canvas; WebView2 may exceed the screen since PR #13).
Canvas limits: each side 320 to 7680 px, even, at most 3840×2160 pixels in total.

The journey adds a matrix, run after the show steps:
- Canvases: 1920×1080 (default), **2520×1080** (owner), 1440×1080 (4:3), 1080×1920 (portrait),
  3840×2160 (largest total), 7680×1080 (widest side). Architect's call on all but the first two.
- For PPT (Vector/Still), PDF, video and image decks, each of Fit, Fill, Stretch on each canvas:
  - Fit: whole slide visible, black bars on the axis where aspects differ, none when aspects match.
  - Fill: no bars, slide covers the canvas, overflow cropped, aspect kept.
  - Stretch: no bars, slide fills the canvas, aspect not kept.
  - A slide whose size equals the canvas: identical result in all three modes.
  - Changing the canvas or the fit while live updates the output without a black frame and without
    replaying a video.
- Web deck on each canvas: the page reports `innerWidth × innerHeight` equal to the canvas, the
  captured frame has the canvas size on the HDMI output and the network renderer, and a page
  laid out with CSS media queries switches layout when the canvas changes (test page in
  `fixtures/web/`).
- The same never-on-screen checks (4.3) run on every combination.
- Real-media mode runs the matrix with the owner's files; CI with fixtures. If the full matrix
  pushes the CI job past 30 min, CI runs 1920×1080 and 2520×1080 only, and the full matrix stays in
  real-media and nightly runs; the PR says which.

### 4.6 Docs cleanup

Delete under `docs/superpowers/` every note, plan and spec not referenced by `FEATURES.md`, the area
files, `PRODUCT.md`, `AGENTS.md`, the skills, `docs/superpowers/plans/README.md` (live rows), or an
open plan. Candidates today: handoffs, `linux-todo-*`, `windows-todo-*`, the cancelled Canva spec,
plan and notes, spikes whose result is in a spec, finished plans whose spec is kept. Keep the
current ui-v2 and dev-workflow plans. The PR lists every deleted file with a one-line reason;
`check:features` must stay green. `.impeccable/` and root images are out of scope unless
unreferenced and listed separately for the owner.

## 5. Order of work

1. Restructure + checker (one PR): area files with today's Behavior moved verbatim, index, checker
   rules, AC format doc in `bridgecast-workflow` skill.
2. AC drafting per area (one PR per area, writers in parallel, verifier per area, owner approves
   each). Never-on-screen area first.
3. Journey test (one PR, can run beside step 2).
4. Docs cleanup (one PR, last).

## 6. Architect's calls (from the builder check)

1. **CI media tools:** the journey runs the real import paths, so `ci.yml` installs `ffmpeg` and
   LibreOffice Impress (with the fonts from `README.md`) for the Linux job. If PPT conversion makes
   the job exceed its 30 min budget, the CI journey drops the PPT deck (PDF, video, image, KV stay)
   and PPT is covered by the real-media run; the PR says which.
2. **Fixtures:** the builder may commit new small fixtures (a short H.264 `.mp4` under 2 MB, a
   `.jpg` under 500 KB for KV and image). In real-media mode a missing file fails the run with a
   message naming the file and the folder.
3. **Gate:** the journey is in the required run, no retries. A flaky journey is fixed, or follows the
   existing BLOCKED rule (README row + issue) and the owner is told.
4. **Output checks:** "content" = at least 5% of sampled pixels are not black and the frame is not
   the desktop (the app state dump says which slide is shown). "Same picture on network" = the
   offscreen renderer reports the same deck, slide and state as the HDMI window, plus the content
   check on its frame; no pixel equality.
5. **Tags vs blocked suites:** an `auto` tag must point at a suite in `test:e2e:all` (the checker reads
   `package.json`); a check in a BLOCKED suite must use `auto-blocked`. `manual` and `none` are
   allowed; the checker prints the count of `[none]` per area.
6. **Staging:** an area file opts in with a first line `<!-- acceptance: required -->`; then every
   entry needs `Acceptance` and may not have `Behavior`. Before opt-in both fields are allowed.
7. **IDs:** `AC-\d{3}\.\d+`; the global rules are `F-000 Never on screen` in the index, ACs
   `AC-000.n`.

## 7. Left to the builder

Exact check messages; how the frame-content check samples pixels; which fixture plays the image
deck in CI; wording of AC within the format.
