# Plans

One row per plan in this folder. Status says where the plan stands today, so an agent or the owner
does not have to guess from git history. Update the row in the same PR that changes the status.

Status values: `TODO | IN PROGRESS | DONE | MERGED | BLOCKED (reason) | REJECTED (reason) | UNKNOWN`.
Rows marked `DONE` or `UNKNOWN` below were derived from the checkboxes in the plan file (every step
checked, or not); they are not verified against `main`. Fix a row when you know better.

| Plan | Title | Status | PR / note |
| --- | --- | --- | --- |
| [2026-10-06-ppt-share.md](2026-10-06-ppt-share.md) | PPT Share Implementation Plan | UNKNOWN | 57 of 64 steps unchecked |
| [2026-10-09-video-slides.md](2026-10-09-video-slides.md) | Video Slides Implementation Plan | UNKNOWN | 33 of 33 steps unchecked |
| [2026-10-12-sections.md](2026-10-12-sections.md) | Sections Implementation Plan | UNKNOWN | 33 of 33 steps unchecked |
| [2026-10-27-canva-import.md](2026-10-27-canva-import.md) | Canva Import Implementation Plan | UNKNOWN | 41 of 41 steps unchecked |
| [2026-10-27-canvas-audio-levels.md](2026-10-27-canvas-audio-levels.md) | Canvas and Audio Levels Implementation Plan | UNKNOWN | 50 of 50 steps unchecked |
| [2026-10-27-libreoffice-linux.md](2026-10-27-libreoffice-linux.md) | LibreOffice Engine and Linux Support Implementation Plan | UNKNOWN | 37 of 37 steps unchecked |
| [2026-10-27-native-slideshow.md](2026-10-27-native-slideshow.md) | Native Slideshow Implementation Plan | UNKNOWN | 47 of 47 steps unchecked |
| [2026-10-27-ndi-output.md](2026-10-27-ndi-output.md) | NDI Output Implementation Plan | UNKNOWN | 35 of 35 steps unchecked |
| [2026-10-27-omt-output.md](2026-10-27-omt-output.md) | OMT Output Implementation Plan | UNKNOWN | 44 of 44 steps unchecked |
| [2026-10-27-web-source.md](2026-10-27-web-source.md) | Web Source (Web Decks) Implementation Plan | UNKNOWN | 40 of 40 steps unchecked |
| [2026-10-30-operator-redesign.md](2026-10-30-operator-redesign.md) | Operator Window Redesign Implementation Plan | UNKNOWN | 42 of 42 steps unchecked |
| [2026-11-01-home-event-tabs-sound.md](2026-11-01-home-event-tabs-sound.md) | Home, Event Tabs and Output Sound Implementation Plan | UNKNOWN | 55 of 55 steps unchecked |
| [2026-11-02-prepare-browser.md](2026-11-02-prepare-browser.md) | Prepare Browser Implementation Plan | UNKNOWN | 45 of 45 steps unchecked |
| [2026-11-05-audit-fixes.md](2026-11-05-audit-fixes.md) | Design, Layout and E2E Audit Fixes Implementation Plan | UNKNOWN | 75 of 75 steps unchecked |
| [2026-11-06-app-tour.md](2026-11-06-app-tour.md) | Plan: first-run app tour (overlay) | UNKNOWN | 0 of 0 steps unchecked |
| [2026-11-06-off-air-and-live-tab.md](2026-11-06-off-air-and-live-tab.md) | Off air and the live tab Implementation Plan | UNKNOWN | 28 of 28 steps unchecked |
| [2026-11-06-pen-apply-and-motion.md](2026-11-06-pen-apply-and-motion.md) | Plan: apply the Bridgecast .pen design to the app, and add minimal motion | UNKNOWN | 0 of 0 steps unchecked |
| [2026-11-16-auto-update.md](2026-11-16-auto-update.md) | Auto-update (notify, download, install) Implementation Plan | DONE | all 35 steps checked |
| [2026-11-17-video-file-import.md](2026-11-17-video-file-import.md) | Video file import Implementation Plan | UNKNOWN | 22 of 22 steps unchecked |
| [2026-11-17-webview2-web-bridge.md](2026-11-17-webview2-web-bridge.md) | WebView2 Web Bridge Implementation Plan | UNKNOWN | 42 of 42 steps unchecked |
| [2026-11-19-output-to-topbar.md](2026-11-19-output-to-topbar.md) | Pindahkan setting Output dan Network dari tab kanan ke chip top bar | UNKNOWN | 0 of 0 steps unchecked |
| [2026-11-20-realtime-zoom.md](2026-11-20-realtime-zoom.md) | Realtime Zoom Implementation Plan | UNKNOWN | 24 of 24 steps unchecked |
| [2026-11-26-mac-native-slideshow.md](2026-11-26-mac-native-slideshow.md) | Mac Native Slideshow Implementation Plan | UNKNOWN | 36 of 36 steps unchecked |
| [2026-11-27-hdmi-desktop-guard.md](2026-11-27-hdmi-desktop-guard.md) | HDMI Desktop Guard Implementation Plan | UNKNOWN | 10 of 10 steps unchecked |
| [2026-11-27-live-sound-controls.md](2026-11-27-live-sound-controls.md) | Live Sound Controls Implementation Plan | DONE | all 29 steps checked |
| [2026-11-28-audio-mixer.md](2026-11-28-audio-mixer.md) | Audio Mixer Implementation Plan | UNKNOWN | 50 of 50 steps unchecked |
| [2026-11-28-dockable-layout.md](2026-11-28-dockable-layout.md) | Dockable Layout Implementation Plan | UNKNOWN | 51 of 51 steps unchecked |
| [2026-11-29-exclusive-clicker-keys.md](2026-11-29-exclusive-clicker-keys.md) | Exclusive Clicker Keys Implementation Plan | UNKNOWN | 30 of 30 steps unchecked |
| [2026-11-29-performance-pass.md](2026-11-29-performance-pass.md) | Performance pass: leaks and idle cost | DONE | all 7 steps checked |
| [2026-12-04-ui-library.md](2026-12-04-ui-library.md) | UI library migration: plan for steps 2 to 6 | UNKNOWN | 50 of 50 steps unchecked |
| [2026-12-05-ppt-mirror-capture.md](2026-12-05-ppt-mirror-capture.md) | Cursor-Free PowerPoint Capture (Mirror Window) Implementation Plan | UNKNOWN | 0 of 0 steps unchecked |
| [2026-12-08-dev-workflow.md](2026-12-08-dev-workflow.md) | Dev workflow (inventory, CI gate, skills) Implementation Plan | IN PROGRESS | Phase 1 in PR `chore/dev-workflow-phase-1`; phases 2 and 3 follow |

## Blocked e2e suites

A suite that fails in CI and has no small fix leaves `test:e2e:all` and is listed here. It still runs
on its own (`npm run test:e2e:media`). Remove the row when the suite is back in `test:e2e:all`.

| Suite | Status | Reason |
| --- | --- | --- |
| `e2e/media.mjs` | BLOCKED (fails on Linux CI; needs ffmpeg) | Not run in CI before this gate (ffmpeg missing, the suite skipped itself). With ffmpeg it fails at `media.mjs:369`: the "Sound…" panel does not show the level set on the transport within 5 s. Needs a look on a machine with ffmpeg. |
| `e2e/layout.mjs` | BLOCKED (1 of 363 checks fails on Linux CI) | `the deck sound popover lies inside the window, on top`: at 1024x640 the Deck sound popover ends at y=644, 4 px below the window (`DeckSound.tsx`, `ui/popover.tsx`; `max-h-[var(--available-height)]` does not cap it). The other 362 checks pass. Runs on its own with `npm run test:e2e:layout`. |
| `e2e/popout.mjs` | BLOCKED (2 checks fail on Linux CI under xvfb + openbox) | `main window still takes clicks while a pop-out dialog is open` and `closing the window with a dialog open: dialog gone, main not inert` (`popout.mjs` ~705, ~740): window focus moves between the main and pop-out windows differently under a window manager. The rest of the suite passes. Runs on its own with `npm run test:e2e:popout`. |
