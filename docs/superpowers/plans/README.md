# Plans

One row per plan, including plans whose file was removed in the docs cleanup. Status says where the
plan stands today, so an agent or the owner does not have to guess from git history. Update the row
in the same PR that changes the status.

Status values: `TODO | IN PROGRESS | DONE | MERGED | BLOCKED (reason) | REJECTED (reason) | UNKNOWN`.
Rows marked `DONE` or `UNKNOWN` below were derived from the checkboxes in the plan file (every step
checked, or not); they are not verified against `main`. Fix a row when you know better.

Rows that read `DONE (doc removed 2026-12-09, see git history)` are plans deleted in the docs
cleanup; their file is no longer in this folder but git history keeps it.

| Plan | Title | Status | PR / note |
| --- | --- | --- | --- |
| 2026-10-06-ppt-share.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-10-09-video-slides.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-10-12-sections.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-10-27-canva-import.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-10-27-canvas-audio-levels.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-10-27-libreoffice-linux.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-10-27-native-slideshow.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-10-27-ndi-output.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-10-27-omt-output.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-10-27-web-source.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-10-30-operator-redesign.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-11-01-home-event-tabs-sound.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-11-02-prepare-browser.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-11-05-audit-fixes.md | DONE (doc removed 2026-12-09, see git history) |
| [2026-11-06-app-tour.md](2026-11-06-app-tour.md) | Plan: first-run app tour (overlay) | UNKNOWN | 0 of 0 steps unchecked |
| [2026-11-06-off-air-and-live-tab.md](2026-11-06-off-air-and-live-tab.md) | Off air and the live tab Implementation Plan | UNKNOWN | 28 of 28 steps unchecked |
| 2026-11-06-pen-apply-and-motion.md | DONE (doc removed 2026-12-09, see git history) |
| [2026-11-16-auto-update.md](2026-11-16-auto-update.md) | Auto-update (notify, download, install) Implementation Plan | DONE | all 35 steps checked |
| 2026-11-17-video-file-import.md | DONE (doc removed 2026-12-09, see git history) |
| [2026-11-17-webview2-web-bridge.md](2026-11-17-webview2-web-bridge.md) | WebView2 Web Bridge Implementation Plan | UNKNOWN | 42 of 42 steps unchecked |
| 2026-11-19-output-to-topbar.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-11-20-realtime-zoom.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-11-26-mac-native-slideshow.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-11-27-hdmi-desktop-guard.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-11-27-live-sound-controls.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-11-28-audio-mixer.md | DONE (doc removed 2026-12-09, see git history) |
| [2026-11-28-dockable-layout.md](2026-11-28-dockable-layout.md) | Dockable Layout Implementation Plan | UNKNOWN | 51 of 51 steps unchecked |
| 2026-11-29-exclusive-clicker-keys.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-11-29-performance-pass.md | DONE (doc removed 2026-12-09, see git history) |
| 2026-12-04-ui-library.md | DONE (doc removed 2026-12-09, see git history) |
| [2026-12-05-ppt-mirror-capture.md](2026-12-05-ppt-mirror-capture.md) | Cursor-Free PowerPoint Capture (Mirror Window) Implementation Plan | UNKNOWN | 0 of 0 steps unchecked |
| [2026-12-08-dev-workflow.md](2026-12-08-dev-workflow.md) | Dev workflow (inventory, CI gate, skills) Implementation Plan | MERGED | Phase 1 (#10), Phase 2 (#26), Phase 3 (#27), Phase 4c (#28), Phase 4a console guard (#30, open) |
| [2026-12-09-acceptance-criteria.md](2026-12-09-acceptance-criteria.md) | Acceptance Criteria, Journey Test, Docs Cleanup Implementation Plan | IN PROGRESS | Task 1 |

## Blocked e2e suites

The required CI run (`npm run test:e2e:all`) has only the suites that pass reliably on Linux CI: smoke, network (OMT/NDI), web, web-bridge and native.
Every other suite is listed here with its cause and a GitHub issue. They still run by hand with `npm run test:e2e:blocked` (all of them) or `npm run test:e2e:<name>`.
Remove a row, and add the suite back to `test:e2e:all`, when it passes on Linux CI.

| Suite | Status | Reason |
| --- | --- | --- |
| `e2e/media.mjs` | BLOCKED (fails; needs ffmpeg) | Skipped itself in CI before (no ffmpeg). With ffmpeg it fails at `media.mjs:369`: the Sound… panel does not show the transport level within 5 s. Issue #14. |
| `e2e/layout.mjs` | BLOCKED (1 of 363 checks fails) | `the deck sound popover lies inside the window, on top`: at 1024x640 the popover ends at y=644, 4 px below the window. Issue #15. |
| `e2e/popout.mjs` | BLOCKED (2 checks fail) | `main window still takes clicks while a pop-out dialog is open` and `closing the window with a dialog open...`: window focus differs under a window manager. Issue #16. |
| `e2e/dock.mjs` | BLOCKED (flaky) | The View menu (`view-menu` alertdialog) does not open within 3 s; passed in one run, failed in the next. Issue #17. |
| `e2e/settings.mjs` | BLOCKED (unverified) | Tab-stop and switch-thumb checks were adjusted for Linux, but the suite has not completed in a run since. Never reached: CI stopped at an earlier suite, so it has never completed on Linux CI. Issue #18. |
| `e2e/layouts.mjs` | BLOCKED (unverified) | Never reached: CI stopped at an earlier suite, so it has never completed on Linux CI. Issue #19. |
| `e2e/tour.mjs` | BLOCKED (unverified) | Never reached: CI stopped at an earlier suite, so it has never completed on Linux CI. Issue #20. |
| `e2e/update.mjs` | BLOCKED (unverified) | Never reached: CI stopped at an earlier suite, so it has never completed on Linux CI. Issue #21. |
| `e2e/new-event.mjs` | BLOCKED (unverified) | Never reached: CI stopped at an earlier suite, so it has never completed on Linux CI. Issue #22. |
| `e2e/clicker.mjs` | BLOCKED (unverified) | Never reached: CI stopped at an earlier suite, so it has never completed on Linux CI. Issue #23. |
| `e2e/mixer.mjs` | BLOCKED (unverified) | Never reached: CI stopped at an earlier suite, so it has never completed on Linux CI. Issue #24. |
| `e2e/app-scheme.mjs` | BLOCKED (unverified) | Never reached: CI stopped at an earlier suite, so it has never completed on Linux CI. Issue #25. |
