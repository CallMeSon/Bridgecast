# Output

### F-013 HDMI output
- Status: active
- Area: output / HDMI
- Behavior:
  - One output (HDMI, second display, Windows Extend mode) shows Program fullscreen in a borderless window that is not focusable. The output never moves onto the operator's own display; the primary display and unknown display ids are refused.
  - With one display HDMI stays off with a message. The saved display is shown as "Saved display (not connected)" when it is gone.
  - HDMI can disappear mid-show: the window hides and returns on its bounds when the same display reconnects, without being rebuilt. A renderer crash rebuilds the window and shows the slide again; the crashed window stays on screen (last frame) until the rebuilt one is ready, so the second display never shows the desktop, and a display event during the wait never re-shows the dead window.
  - Removed or out of scope: a second output with different content, transcript, timer, nested sections, remote control from other devices.
- Code: src/main/display-output.ts, src/main/hdmi-plan.ts, src/main/park.ts, src/renderer/src/OutputView.tsx, src/renderer/src/components/HdmiSection.tsx, src/renderer/src/components/OutputMenu.tsx
- Tests:
  - src/main/display-output.test.ts
  - src/main/hdmi-plan.test.ts
  - src/main/park.test.ts
  - src/shared/displays.test.ts
  - e2e/smoke.mjs › "main refuses the primary display"
  - e2e/smoke.mjs › "one HDMI window through unplug, re-plug and resize (never rebuilt)"
  - e2e/smoke.mjs › "HDMI window cannot be closed"
  - e2e/smoke.mjs › "HDMI output stays on screen through a renderer crash and rebuild"
- Manual: docs/test-checklist.md › "Output HDMI"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
- Changed:
  - 2026-12-09 renderer crash keeps the crashed window as a cover until the rebuilt one is ready (issue #43)

### F-014 Canvas size
- Status: active
- Area: output / Canvas
- Behavior:
  - The output has a canvas size, default 1920×1080 per machine (header Canvas chip) with an optional override per event (Deck settings, "Canvas for this event…"). Slides are drawn into the canvas, which is scaled to the HDMI window.
  - Presets 1920×1080, 3840×2160, 1280×720, Match HDMI display or Custom; each side is 320 to 7680 px, rounded down to even, at most 3840×2160 pixels in total.
  - Changing it while a slide is on air asks for confirmation.
  - Settings written by a build older than 2026-10-27 lose the canvas (no deck is lost).
- Code: src/shared/canvas.ts, src/renderer/src/components/CanvasPicker.tsx, src/renderer/src/components/EventCanvasDialog.tsx, src/renderer/src/canvas-repaint.ts
- Tests:
  - src/shared/canvas.test.ts
  - src/renderer/src/canvas-repaint.test.ts
  - e2e/network.mjs › "frames become 3840x1080 after the event canvas change (sender restarted)"
- Manual: docs/test-checklist.md › "Canvas dan Fit"
- Spec: docs/superpowers/specs/2026-10-27-canvas-audio-levels-design.md

### F-015 Fit, Fill and Stretch
- Status: active
- Area: output / Deck settings
- Behavior:
  - Each deck chooses (deck menu, "Display mode") how its slides fill the canvas: Fit (whole slide, black bars, default), Fill (crops to cover) or Stretch (distorted).
  - The KV is always Fit and strip thumbnails stay Fit. Changing it for the live deck updates the output at once and never replays a video slide.
- Code: src/renderer/src/components/deck-fit.ts, src/renderer/src/components/DeckSettings.tsx, src/renderer/src/components/SlideLayers.tsx
- Tests:
  - src/renderer/src/layers.test.ts
  - e2e/smoke.mjs › "KV on: the top layer is data-fit="fit" though the deck is Stretch"
- Manual: docs/test-checklist.md › "Canvas dan Fit"
- Spec: docs/superpowers/specs/2026-10-27-canvas-audio-levels-design.md

### F-016 OMT network output
- Status: active
- Area: output / network
- Behavior:
  - Program, with its sound, can be sent over the LAN with Open Media Transport (vMix 29+, OBS 31+ with the OMT plugin; Resolume best effort, unverified). The picture size is the canvas; frame rate 30 (default) or 60; the source name is shown as "HOSTNAME (NAME)".
  - OMT works with or without HDMI through its own offscreen renderer. Changing canvas, frame rate or name restarts the sender.
  - A missing libomt puts OMT in an error state and never stops HDMI. A renderer crash keeps sending the last content.
  - Windows asks to allow Bridgecast through the firewall the first time OMT is switched on.
- Code: src/main/omt, src/main/net, src/main/net-output.ts, src/shared/omt.ts, src/renderer/src/omt.ts, src/renderer/src/omt-tap.worklet.ts, src/renderer/src/components/OmtSection.tsx, src/renderer/src/components/NetworkSection.tsx
- Tests:
  - src/main/omt/sender.test.ts
  - src/main/omt/frame-clock.test.ts
  - src/shared/omt.test.ts
  - e2e/network.mjs › "OMT frames reach the sender and turn non-black after output:ready"
  - e2e/network.mjs › "after the renderer crash the sender keeps sending"
  - e2e/network.mjs › "OMT reports an error without its library"
- Manual: docs/test-checklist.md › "Output OMT (network)"
- Spec: docs/superpowers/specs/2026-10-27-omt-output-design.md

### F-017 NDI network output
- Status: windows-only
- Area: output / network
- Behavior:
  - The same Program, with its sound, can be sent as an NDI source alone or together with OMT (vMix, OBS with DistroAV, NDI Monitor). OMT and NDI share one offscreen renderer and one frame clock; the frame rate applies to both.
  - The NDI Runtime is never bundled: the Windows installer downloads it when missing; if the download fails the app says the runtime is not installed.
  - Not yet verified on Windows or with a real receiver; the tests use a fake binding.
- Code: src/main/ndi, src/main/net, src/renderer/src/components/NdiSection.tsx
- Tests:
  - src/main/ndi/binding.test.ts
  - src/main/net/fake-binding.test.ts
  - e2e/network.mjs › "NDI frames carry the same content as OMT"
  - e2e/network.mjs › "NDI off: the NDI target no longer receives frames (destroyed)"
  - e2e/network.mjs › "frame rate 60: both targets restarted and every new frame reports fps 60"
- Manual: docs/test-checklist.md › "Output NDI (network)"
- Spec: docs/superpowers/specs/2026-10-27-omt-output-design.md
- Changed:
  - 2026-10-08 removed for SDK licensing; 2026-10-27 re-added

### F-021 Program zoom and pan
- Status: active
- Area: operator / Program
- Behavior:
  - The Program monitor and the HDMI window zoom and pan together (Ctrl+wheel, Pan arrows, drag); pan arrows are disabled at 1x and at the edges, holding one keeps moving.
- Code: src/renderer/src/components/ZoomControls.tsx, src/shared/zoom.ts, src/shared/pan-hold.ts, src/renderer/src/use-instant-zoom.ts, src/renderer/src/use-monitor-zoom.ts
- Tests:
  - src/shared/zoom.test.ts
  - src/shared/pan-hold.test.ts
  - e2e/smoke.mjs › "holding Pan right keeps moving the HDMI window"
  - e2e/smoke.mjs › "Pan right is disabled at the right edge"
- Manual: docs/test-checklist.md › "Zoom (HDMI dan monitor)"
- Spec: docs/superpowers/specs/2026-11-20-realtime-zoom-design.md

### F-048 HDMI desktop guard (Linux GNOME)
- Status: active
- Area: platform / Linux
- Behavior:
  - While HDMI shows, laptop actions must not change that screen: through `gsettings` the app turns off the Super key (Activities), hot corners, the app grid and overview shortcuts, show desktop and Super+P, and keeps the display awake. It is automatic, with no setting.
  - While the HDMI renderer is rebuilt after a crash the output still counts as showing (the crashed window stays up as a cover), so the guard stays on.
  - The settings come back when HDMI stops showing (off, hidden or error) and on quit; after a crash or power cut they come back at the next start (originals saved in `<userData>/desktop-guard.json`). A setting the user changes meanwhile is left alone, and a `gsettings` failure is only logged.
  - Known limits: the three-finger swipe, notifications, Alt+Tab, other desktops, Windows and macOS are not covered. Not verified with a real second display.
- Code: src/main/desktop-guard.ts, src/main/index.ts
- Tests:
  - src/main/desktop-guard.test.ts
  - src/main/display-output.test.ts
- Manual: docs/test-checklist.md › "Penjaga desktop HDMI (Linux)"
- Spec: docs/superpowers/specs/2026-11-27-hdmi-desktop-guard-design.md
- Changed:
  - 2026-12-09 stays active while the HDMI renderer is rebuilt after a crash (issue #43)
