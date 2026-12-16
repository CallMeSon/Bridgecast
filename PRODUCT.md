# Product

Name: Bridgecast. Tagline: From slide to screen, live. Brand and voice: `docs/brand/`.
Version at writing: 0.4.1. Per-feature behaviour lives in [`FEATURES.md`](FEATURES.md); this file
says who the product is for, what it must never do, what is in and out of scope, and the rules
every screen follows.

<!-- impeccable:product-schema 1 -->

## Platform

web

(Electron desktop app; the UI is a web renderer. One operator window plus a borderless fullscreen
output window on a second display, and optional network outputs.)

### Support matrix (decided 2026-12-08)

| Platform | Level | Installer | Decks that play Native | Notes |
|---|---|---|---|---|
| Windows 10/11 | **Main**: every release is field-checked here | NSIS `.exe`, auto-update | PowerPoint (COM) | WebView2 for web decks; keyboard hook for exclusive clicker keys |
| Linux (X11, or Wayland via Xwayland) | **Supported**: release builds, automated tests run here | AppImage, `.deb`, auto-update | LibreOffice Impress | GNOME HDMI desktop guard; Chrome optional for web decks |
| macOS 13+ | **Beta**: built and shipped, not field-checked, may lag | `.dmg` (no update UI) | PowerPoint for Mac (helper) | Keynote or LibreOffice fallback for import |

A release is a version whose Windows and Linux artifacts are attached to the same `vX.Y.Z`
(`node scripts/release.mjs --check X.Y.Z`). macOS builds are attached when they pass; a missing
macOS build never blocks a release.

## Users

Ranked: the second persona sets the safety bar, the first sets the speed bar.

1. **AV technician / event vendor**: runs many events and clients, knows broadcast terms, drives
   everything from the keyboard, needs speed and network outputs (OMT/NDI to vMix or OBS).
2. **Client staff or committee member**: runs their own internal event once in a while, under
   pressure, in a dark room, often with a speaker holding a clicker. Must not be able to put a
   wrong thing on screen by accident.

Their job: keep the right slide on the projector or LED screen for every speaker in an event.
Without Bridgecast they switch between PowerPoint windows, and the audience sees the desktop or
the wrong deck.

## Product Purpose

- Keep every deck of an event (PowerPoint, PDF, video, image, web page) in one library and put the
  live slide ("Program") on the HDMI output and the network outputs, controlled from one operator
  window with keys or a clicker.
- **Never on screen** (hard rules, guarded by tests where possible): the desktop, a black flash,
  a wrong slide, the next speaker's deck by accident, an error page, the operator's own display.
- The operator always knows what is on air and what Next will do.

## Positioning

- Not "PowerPoint on a second screen": Bridgecast owns the Program output and behaves like a
  broadcast program bus: tally LIVE / FROZEN / BLACK / KV / STANDBY, Cut or Fade, Freeze as a
  preview, a key visual hold image. Preview is a switch that browses slides without touching the
  output; it is not a second bus.
- Offline by default. A web deck is the only part of a show that needs the network, and it is
  guarded by a ready gate before air and HOLD while live.
- Free, shared with other operators. Not sold.

## Scope

In scope (details per feature in `FEATURES.md`):

- Events: create, open in tabs, Home browser, archive, **rename and delete (to build, decided
  2026-12-08)**, per-event canvas and outputs.
- Decks: import PPTX/PPT/PDF/video/image, web pages, sections, reorder by drag or Alt+Up/Down,
  Native / Vector / Still playback, Edit in PowerPoint and Revert.
- Show control: Next/Prev, Freeze, Black (with Undo), KV, Off air, deck and section jumps, auto
  advance, clicker keys in the background.
- Outputs: HDMI, OMT, NDI, canvas size, Fit / Fill / Stretch, sound routing, deck and master
  volume, audio mixer and meter, monitor device.
- Workspace: dockable panels, layout presets and saved layouts, pop-out windows, program zoom,
  light/dark theme, accent colour, reduce motion, first-run tour, auto-update.

Non-goals (will not be built unless this file changes):

- A second output with different content.
- Remote control from other devices (phone, tablet, web).
- Transcript, speech-to-text, timers, nested sections.
- Canva link import, Canva OAuth or a cloud service (cancelled 2026-10-31; Canva plays as a web
  deck).
- Accounts, cloud sync, analytics or telemetry.
- Editing slide content inside Bridgecast (Edit in PowerPoint only).

## Operating Context

- Workflow: create an event, import decks (button or drag and drop), order them, set a KV, connect
  HDMI and choose the display, then run the show with keys or a clicker.
- Keys: Space / Right / Down / PageDown = Next; Left / Up / PageUp = Prev; F = Freeze; B or "." =
  Black; K = KV; N / Shift+N = next / previous section; D / Shift+D = next / previous deck. On a live
  web page Next/Prev go to the page; D, Shift+D, N, Shift+N, B and K leave it.
- Venue: dark room, time pressure, HDMI that can disappear mid-show, sometimes no internet.

## Cross-app UX rules

1. **Saving (decided 2026-12-08):** settings and per-item options save automatically, and every
   change shows a visible "Saved" confirmation where it was made. No form needs a separate Save
   button; a dialog that creates something (New event, Add web page) has a primary action and
   Cancel.
2. **Output-changing actions:** anything that changes what the audience sees from a menu or button
   (Off air, take another event, canvas change while live) asks for confirmation or offers Undo.
   Black keeps Undo; Off air keeps its confirm. Keys used during a show never ask.
3. **Errors** name the problem and the recovery action.
4. **Keyboard and clicker first**: nothing during a show needs precise mouse work; every mouse-only
   path (reorder, menus) has a keyboard route.
5. **One name per thing** in the UI, docs and code: Decks (not Library), Network (sound route to
   OMT/NDI), Program, Info. A rename updates all three.
6. **State is shown by text and shape, not colour alone**; WCAG 2.1 AA for the operator window.
7. UI language is English; broadcast terms stay as they are.

## Product Principles

1. What is on air is never ambiguous.
2. Mistakes must not reach the screen: guard rails over speed.
3. Keyboard and clicker first, mouse second.
4. Works for an expert and a first-time committee member in a dark room.
5. Offline and self-contained, except a guarded web deck.

## Success measures

Proposed; to confirm with the owner.

- Zero desktop, black-flash or wrong-deck frames on air: automated (`smoke` no-black-gap checks,
  fallback tests) and in every Windows field check.
- A first-time operator runs a three-deck event (import, take, Freeze, Black, Off air) without
  help in under 10 minutes.
- Every release passes the required CI gate and the Windows field checklist sections for what it
  changed.
- No feature in `FEATURES.md` disappears without an approved `removed` entry.

## Accessibility & Inclusion

- Both themes keep high-contrast text; red is reserved for on-air tallies and amber for "next";
  state is never colour alone.
- Fully operable by keyboard and presentation clicker; WCAG 2.1 AA target for the operator window.

## Roadmap

Now:
- Dev workflow: CI gate (done), `FEATURES.md` inventory (in review), agent guides and skills, then
  user-level safeguards (visual regression, journeys, Windows CI).
- UI v2 migration to Untitled UI (in progress on `ui-v2`), including Prepare View and Fit / Fill /
  Stretch placement (issue #12).

Next:
- Event rename and delete.
- "Saved" confirmation across settings (rule 1).
- Fix the e2e suites blocked on Linux CI (#14 to #25).

Later:
- Windows field checks still open in `docs/test-checklist.md` (native PowerPoint, NDI with real
  receivers, auto-update install, second display).

## Compatibility

- Data saved by a newer build must not be edited by an older one: builds before 2026-10-12 drift
  section boundaries; before 2026-10-27 drop canvas, Fit and volumes; before 2026-11-27 cap deck
  volume at 100. No deck or slide is lost in any of these cases.

## Brand Commitments

- Name: Bridgecast (appId com.bridgecast.app).
- Do not invent a logo or mascot beyond `resources/brand/`.

## Evidence on Hand

- Test fixtures in `fixtures/`; screenshots in `docs/ui/reference/` (planned).
- No users, customers, testimonials, metrics or press yet; the field test on a real event PC is
  still pending. Do not fabricate any of these.

NDI® is a registered trademark of Vizrt NDI AB.
