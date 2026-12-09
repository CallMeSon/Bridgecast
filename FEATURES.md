# FEATURES

The inventory of everything an operator can see or use in Bridgecast. Each entry says what the feature does, where its code lives, which tests guard it and which field checks cover what only a real Windows PC can show. `npm run check:features` (and CI, step "Feature inventory") fails when an entry is incomplete, a path it names is gone, an e2e reference matches no `check(...)` message, or a manual heading is missing from `docs/test-checklist.md`.

Rules (spec: `docs/superpowers/specs/2026-12-08-dev-workflow-design.md`, 5.1 to 5.3):

- One entry per feature the operator can see or use: `### F-nnn Title`, then `Status`, `Area`, `Behavior`, `Code`, `Tests`, `Manual`, `Spec`, `Changed`.
- `Status` is `active`, `windows-only` (real behavior is only checked by hand; needs `Manual`) or `removed` (needs `Removed: <date>, approved by owner (<reason or link>)`).
- An `active` feature needs at least one `Tests` item: a test file, or `e2e/<suite>.mjs › "text"` where the text is part of a literal `check(...)` message in that suite. Only `smoke`, `network`, `web`, `web-bridge` and `native` run in required CI; a suite listed in `docs/superpowers/plans/README.md` as BLOCKED does not.
- `Code` lists files or folders, never globs. Moving or deleting a file means updating `Code` in the same PR.
- Changing or removing behavior needs the owner's approval first; update the entry and add a `Changed` line in the same PR.
- IDs are never reused. A removed feature keeps its entry.
- Windows or macOS behavior that automated tests cannot show stays `windows-only` with a `Manual` heading; the `Tests` there only cover the fake path.

## Show controls

### F-001 Transport bar
- Status: active
- Area: operator / Program column
- Behavior:
  - One slim row under the monitor: Prev, position (zero-padded, for example 03 / 12), Next, Freeze, KV, Black, and at the right end the sound of the deck on air, Monitor and the output sound button.
  - The buttons never disappear; they are disabled when they cannot act (no deck, nothing to freeze, no KV).
  - Black shows a toast with Undo for a few seconds.
- Code: src/renderer/src/components/TransportBar.tsx, src/renderer/src/components/transport.ts
- Tests:
  - src/renderer/src/components/transport.test.ts
  - e2e/smoke.mjs › "transport bar shows Prev, position, Next, Freeze, KV and Black"
  - e2e/smoke.mjs › "transport and controls fit above the strip at 1280×720"
- Manual: docs/test-checklist.md › "Jendela operator yang didesain ulang (Windows)"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
- Changed:
  - 2026-10-30 one slim transport bar replaces the old controls (operator redesign)
  - 2026-11-27 live sound controls added to the bar

### F-002 Tally and Program state
- Status: active
- Area: operator / Program
- Behavior:
  - The Program behaves like a broadcast program bus with the tally states LIVE, FROZEN, BLACK, KV and STANDBY, Cut or Fade between slides, and no separate Preview bus (Next and Prev change Program directly).
  - What is on air is never ambiguous; the output never shows the desktop, a wrong slide or a black flash by accident.
  - Terminology is fixed: event, deck, slide, Program (PGM), Next, Prev, Freeze, Black, KV, Cut, Fade.
- Code: src/shared/program.ts, src/renderer/src/components/program-copy.ts, src/renderer/src/components/Program.tsx, src/renderer/src/model.ts
- Tests:
  - src/shared/program.test.ts
  - src/renderer/src/components/program-copy.test.ts
  - src/renderer/src/model.test.ts
  - e2e/smoke.mjs › "empty app shows STANDBY"
  - e2e/smoke.mjs › "Space puts the next slide LIVE"
  - e2e/smoke.mjs › "ArrowRight after a click on Fade takes the next slide and the transition stays Fade"
- Manual: docs/test-checklist.md › "Persiapan"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

### F-003 Next and Prev
- Status: active
- Area: operator / keys
- Behavior:
  - Space, Right, Down and PageDown are Next; Left, Up and PageUp are Prev (Down and Up are for clickers that send arrow keys).
  - A held key or a repeated key event never skips slides.
  - Keys work while a Bridgecast window has focus. Alt+arrows reorder and never act as Prev or Next.
  - On a live web page Next and Prev go to the page as one arrow key per press and never move the deck position.
- Code: src/renderer/src/model.ts, src/renderer/src/App.tsx, src/shared/program.ts
- Tests:
  - src/renderer/src/model.test.ts
  - src/shared/program.test.ts
  - e2e/smoke.mjs › "Space puts the next slide LIVE"
  - e2e/smoke.mjs › "ArrowLeft goes back"
  - e2e/smoke.mjs › "a held Space advances exactly one slide"
  - e2e/smoke.mjs › "synthetic repeated ArrowRight is ignored"
  - e2e/web.mjs › "two presses = counter 2 (one key per press)"
- Manual: docs/test-checklist.md › "Persiapan"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

### F-004 Freeze
- Status: active
- Area: operator / Program
- Behavior:
  - F freezes the output while the operator moves a preview; the Next panel is titled Preview and shows the position slide.
  - Unfreeze keeps the held slide live and returns the position to it (changed 2026-10-08 at the user's request).
  - Freezing needs a slide on the output; unfreezing is always possible.
- Code: src/shared/program.ts, src/renderer/src/components/TransportBar.tsx, src/renderer/src/components/UpNext.tsx
- Tests:
  - src/shared/program.test.ts
  - e2e/smoke.mjs › "F shows FROZEN"
  - e2e/smoke.mjs › "unfreeze keeps slide 2 on the output; the position returns to 2 / 3"
  - e2e/smoke.mjs › "frozen: Next panel titled Preview"
- Manual: docs/test-checklist.md › "Jendela operator yang didesain ulang (Windows)"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
- Changed:
  - 2026-10-08 unfreeze keeps the held slide live (before, unfreeze took the preview live)

### F-005 Black
- Status: active
- Area: operator / Program
- Behavior:
  - B or "." turns the output fully black; pressing again returns the slide at once. Black turns KV off.
  - The transport Black button mirrors the state with aria-pressed.
- Code: src/shared/program.ts, src/renderer/src/components/TransportBar.tsx
- Tests:
  - src/shared/program.test.ts
  - e2e/smoke.mjs › "B shows BLACK"
  - e2e/smoke.mjs › "B and F again return to LIVE"
  - e2e/smoke.mjs › "Black then Black off shows the last frame at once"
  - e2e/network.mjs › "Black makes the frames black"
- Manual: docs/test-checklist.md › "Jendela operator yang didesain ulang (Windows)"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

### F-006 Key visual (KV)
- Status: active
- Area: operator / Program, Decks panel
- Behavior:
  - An optional KV (key visual) image per event; K shows it on the output, K again returns to the slide.
  - With nothing on air a KV shows at STANDBY and the tally stays STANDBY. The KV is always Fit.
  - The KV button is disabled without a KV; a KV on air can be removed directly and the slide comes back.
  - Switching event while the KV is forced on keeps the same KV image on the output.
- Code: src/shared/program.ts, src/renderer/src/components/Library.tsx, src/renderer/src/components/TransportBar.tsx, src/main/library.ts
- Tests:
  - src/shared/program.test.ts
  - e2e/smoke.mjs › "K: KV button pressed"
  - e2e/smoke.mjs › "K, B, K, K: KV and Black take turns and the slide comes back"
  - e2e/smoke.mjs › "STANDBY with a KV: the output shows the KV colour"
  - e2e/smoke.mjs › "KV removed on air: KV button disabled, slide back on the output"
  - e2e/network.mjs › "KV: frames show the KV colour"
- Manual: docs/test-checklist.md › "Library dan event"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

### F-007 Deck jumps (D and Shift+D)
- Status: active
- Area: operator / keys
- Behavior:
  - D takes the next deck and Shift+D the previous one; they work for every deck. Shift decides, never the letter case (Caps Lock).
  - On a live web page the keys that leave it are D, Shift+D, N, Shift+N, B and K.
- Code: src/renderer/src/model.ts, src/shared/program.ts
- Tests:
  - src/renderer/src/model.test.ts
  - e2e/web.mjs › "D takes the next deck (a ready web deck)"
  - e2e/web.mjs › "Shift+D takes the previous deck"
- Manual: docs/test-checklist.md › "Deck web (browser source)"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

### F-008 Sections
- Status: active
- Area: operator / Decks panel
- Behavior:
  - Optional dividers in the deck list: Add section (also in the deck menu), rename, move, remove. Removing a section deletes only the row.
  - A section is a boundary for auto advance: the clicker stops at its last slide and Up next shows "End of section".
  - N and Shift+N jump to the next and previous section and go live at once; while frozen they only move the preview.
  - Events with sections must not be edited in a build older than 2026-10-12 (section positions would drift; no deck is lost).
- Code: src/shared/sections.ts, src/renderer/src/components/SectionRow.tsx, src/renderer/src/components/DeckPanel.tsx
- Tests:
  - src/shared/sections.test.ts
  - e2e/smoke.mjs › "sections: Space on the last slide of a section does not cross into the next one"
  - e2e/smoke.mjs › "sections: N takes deck 3, slide 1, live"
  - e2e/smoke.mjs › "sections: Shift+N goes back to deck 1, slide 1, live"
- Manual: docs/test-checklist.md › "Library dan event"
- Spec: docs/superpowers/specs/2026-10-12-sections-design.md

### F-009 Auto advance
- Status: active
- Area: operator / Settings
- Behavior:
  - Off by default, so a clicker stops at the end of the live deck ("Next stops here. Choose <deck> to continue."). A saved switch.
  - On, Next at the end of a deck goes to the next deck and Prev at the start goes back, never across a section boundary.
- Code: src/shared/program.ts, src/renderer/src/components/Controls.tsx, src/renderer/src/components/UpNext.tsx
- Tests:
  - src/shared/program.test.ts
  - e2e/smoke.mjs › "auto advance is off by default"
  - e2e/smoke.mjs › "on: PageDown on the last slide goes on to the next deck"
  - e2e/smoke.mjs › "auto advance saved in settings.json"
- Manual: docs/test-checklist.md › "Library dan event"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

### F-010 Off air
- Status: active
- Area: operator / header, Home
- Behavior:
  - The Off air button (Home on-air banner and the console header, left of the Settings gear) opens a modal alert "Take <event> off air?" with "The output goes to STANDBY.", a destructive "Take off air" button and Cancel with the initial focus.
  - Esc and Cancel close it, a click outside does nothing, focus returns to the Off air button, and no show key reaches the console or Home while it is open (pop-outs included).
  - It returns the output to STANDBY, never Black, and keeps the event's position. The header has no Off air button while nothing is on air.
- Code: src/renderer/src/components/OffAirButton.tsx, src/renderer/src/components/Header.tsx, src/renderer/src/components/Home.tsx
- Tests:
  - src/shared/program.test.ts
  - e2e/smoke.mjs › "the header confirm says Take off air and opens with Cancel focused"
  - e2e/smoke.mjs › "the Off air question is a modal alert dialog"
  - e2e/smoke.mjs › "Off air returns the output to STANDBY, not Black, and no tab is live"
- Manual: docs/test-checklist.md › "Home dan tab event (Windows)"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
- Changed:
  - 2026-11-06 Off air returns to STANDBY, never Black (user decision)
  - 2026-11-17 Off air moved from Controls to the header
  - 2026-12-05 confirmation is a centred modal alert (Base UI AlertDialog)

### F-011 Up next and Slide strip
- Status: active
- Area: operator / panels
- Behavior:
  - Up next names the next slide or deck ("No next deck", "Next deck: <name>", "End of section") and is titled Preview while frozen.
  - The Slide strip is a timeline of the deck's thumbnails; slides can be moved with Alt+arrows, video slides carry a play mark. Speaker notes show in the Notes panel.
  - The Up next card never flashes black from slide to slide.
- Code: src/renderer/src/components/UpNext.tsx, src/renderer/src/components/Strip.tsx, src/renderer/src/components/Slide.tsx, src/renderer/src/components/NotesPanel.tsx
- Tests:
  - src/renderer/src/model.test.ts
  - e2e/smoke.mjs › "end of deck in Next panel"
  - e2e/smoke.mjs › "Alt+ArrowRight moves the focused thumbnail one place right"
  - e2e/smoke.mjs › "Up next card never flashes black from slide to slide"
- Manual: docs/test-checklist.md › "Jendela operator yang didesain ulang (Windows)"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

### F-012 Errors name the problem and the recovery
- Status: active
- Area: operator / all
- Behavior:
  - Every user-facing error names the problem and the recovery action.
  - A failed action shows a persistent notice (role=alert) with main's message; the Program is unchanged. The notice stays until dismissed or the next success.
- Code: src/renderer/src/components/ActionError.tsx
- Tests:
  - e2e/smoke.mjs › "a failed Next shows a persistent role=alert notice with main's message"
  - e2e/smoke.mjs › "the notice clears on the next successful action"
- Manual: docs/test-checklist.md › "Persiapan"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

## Output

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

### F-018 Deck and master volume
- Status: active
- Area: output / sound
- Behavior:
  - Every deck has a volume (0 to 400; above 100 boosts and can distort) and a mute (deck menu, "Sound…"); the Sound chip popover has a master volume next to Mute all. Sound is deck volume times master volume, 0 when either is muted; a change is smooth and does not replay the live video.
  - The transport bar has a mute and a level for the deck on air, never the selected deck; both are saved to that deck. Above 100% the transport level tooltip shows the boost hint.
  - The mouse wheel over a level changes it (5 per notch, 1 with Shift); the number is an editable field clamped to 0 to 400 (decks) or 0 to 100 (master). A deck not on air is set in its menu or the Audio mixer.
  - Output sound goes through the Web Audio API and falls back to the video's own volume.
  - A build older than 2026-11-27 cuts a deck volume above 100 down to 100.
- Code: src/shared/audio-levels.ts, src/renderer/src/output-audio.ts, src/renderer/src/components/VolumeSlider.tsx, src/renderer/src/components/VolumeNumber.tsx, src/renderer/src/components/LiveDeckSound.tsx, src/renderer/src/components/DeckSound.tsx, src/renderer/src/components/useVolumeWheel.ts
- Tests:
  - src/shared/audio-levels.test.ts
  - src/renderer/src/components/volume-input.test.ts
  - src/renderer/src/components/volume.test.ts
  - src/renderer/src/components/live-deck-sound.test.ts
  - src/renderer/src/output-audio.test.ts
  - e2e/smoke.mjs › "Mute audio mutes the HDMI output's playing video at once and is saved"
- Manual: docs/test-checklist.md › "Kontrol suara live"
- Spec: docs/superpowers/specs/2026-11-27-live-sound-controls-design.md
- Changed:
  - 2026-11-27 volume range 0 to 200 and live sound controls
  - 2026-12-03 volume range 0 to 400
  - 2026-12-05 wheel and typed percentage; the level of the deck on air is set only in the transport bar

### F-019 Sound devices and routes
- Status: windows-only
- Area: output / Settings > Sound
- Behavior:
  - Settings > Sound holds the audio device ("Default (Windows)", "Default (system)" on Linux and macOS, or a named device; the private LibreOffice sink `pptshare_lo` is never listed), Monitor device ("Same as output device" or a named one) and Sound to (Local device, Network, Both). The Sound chip popover has the same pickers.
  - Rule: exactly one window plays the sound on this PC (the HDMI window while it shows, otherwise the OMT window while OMT runs); route Network silences this PC, Local keeps it off the network.
  - A saved device that is not connected shows a warning and plays on the default device. Monitor plays on the output device when its own device is gone; the audience never hears Monitor.
  - The transport sound button mutes the output sound (HDMI, native PowerPoint, web decks and the network sound).
  - Windows device lists, unplug and default-follow are unverified.
- Code: src/renderer/src/components/SoundSection.tsx, src/renderer/src/components/AudioDevicePicker.tsx, src/renderer/src/components/AudioSection.tsx, src/renderer/src/audio.ts, src/renderer/src/use-monitor-sound.ts
- Tests:
  - src/renderer/src/audio.test.ts
  - e2e/smoke.mjs › "choosing an audio device routes the output sound to it via setSinkId"
  - e2e/smoke.mjs › "a saved audio device that is gone shows the warning in the HDMI section"
  - e2e/network.mjs › "HDMI showing: exactly one window plays locally (HDMI), the HDMI window never taps"
  - e2e/network.mjs › "route OMT: nobody plays locally, the OMT window taps"
- Manual: docs/test-checklist.md › "Program sound meter and operator Monitor (Windows)"
- Spec: docs/superpowers/specs/2026-10-27-canvas-audio-levels-design.md
- Changed:
  - 2026-11-27 Monitor device added

### F-020 Audio mixer and level meter
- Status: windows-only
- Area: operator / Audio panel
- Behavior:
  - The Audio panel is a mixer with a fader and meter per deck, a master, a limiter and Mute all; the Program sound meter shows the level of what is on air.
  - A fader accepts the wheel and a typed percentage like the other volume controls.
- Code: src/renderer/src/components/AudioMixer.tsx, src/renderer/src/components/MixerFader.tsx, src/renderer/src/components/AudioMeter.tsx, src/renderer/src/components/ZoneMeter.tsx, src/renderer/src/mixer-model.ts, src/shared/limiter.ts, src/shared/audio-meter.ts, src/renderer/src/limiter.worklet.ts
- Tests:
  - src/renderer/src/mixer-model.test.ts
  - src/shared/limiter.test.ts
  - src/shared/audio-meter.test.ts
  - e2e/mixer.mjs › "a fader at 250 saves audio.volume 250"
- Manual: docs/test-checklist.md › "Audio Mixer and limiter (Windows)"
- Spec: docs/superpowers/specs/2026-11-28-audio-mixer-design.md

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

## Decks

### F-022 Import and library
- Status: active
- Area: decks / import
- Behavior:
  - Create an event (starts empty), import .pptx, .ppt and .pdf by button or drag and drop with per-file progress; reorder (drag, Alt+arrows, menu) and rename decks. Every deck is also converted to PNG slides (1920 px wide) with speaker notes; the PNG is the fallback.
  - Importing never changes the output. An unsupported file shows an error row that a click removes. The drop overlay only appears for files, not for reordering drags.
  - Removing a deck asks "Remove this deck?" inline, and removing the live deck leaves STANDBY, never an image.
  - The import queue runs one conversion at a time. The PowerPoint file is kept as `original.*` and is never modified.
- Code: src/main/import, src/main/import-queue.ts, src/main/library.ts, src/renderer/src/import, src/renderer/src/components/Library.tsx, src/renderer/src/components/DeckPanel.tsx, src/renderer/src/components/DropOverlay.tsx, src/renderer/src/components/ImportFormat.tsx, src/renderer/src/components/deck-row.ts
- Tests:
  - src/main/import-queue.test.ts
  - src/main/import/pptx.test.ts
  - src/main/import/pdf-source.test.ts
  - src/main/library.test.ts
  - src/renderer/src/components/deck-row.test.ts
  - e2e/smoke.mjs › "dropped PDF imported as a 3-slide deck into the active event"
  - e2e/smoke.mjs › "dropped PPTX imported through the queue"
  - e2e/smoke.mjs › "dropping files does not change the output"
  - e2e/smoke.mjs › "inline confirmation "Remove this deck?" (no modal)"
  - e2e/smoke.mjs › "rename from the deck menu saves the new name, slides untouched"
- Manual: docs/test-checklist.md › "Impor"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

### F-023 Native PowerPoint slide show
- Status: windows-only
- Area: decks / playback
- Behavior:
  - A PowerPoint deck plays Native: the real slide show in a window, captured into every output, so animations, video and sound inside slides play; Next walks click steps. The chip says Native · Opening, Ready or Fallback. Windows with PowerPoint, and macOS 13+ with PowerPoint for Mac (see F-027).
  - The window is captured with `desktopCapturer` and its sound comes through a named pipe; the helper `native/ppt-bridge` drives PowerPoint through COM and never kills a `POWERPNT.EXE` it did not start.
  - Implemented and verified with a fake engine (`npm run test:e2e:native`); the PowerPoint bridge, window capture and sound pipe are unverified on a real Windows PC.
- Code: src/main/slideshow, native/ppt-bridge, src/renderer/src/slideshow.ts, src/renderer/src/slideshow-sound.ts, src/renderer/src/components/StreamLayer.tsx, src/renderer/src/components/NativeNotices.tsx
- Tests:
  - src/main/slideshow/manager.test.ts
  - src/main/slideshow/walk.test.ts
  - src/main/slideshow/powerpoint-engine.test.ts
  - e2e/native.mjs › "the native deck chip says Native · Ready"
  - e2e/native.mjs › "take puts the native deck live"
  - e2e/native.mjs › "the 4th Next moves to slide 2 (new take)"
- Manual: docs/test-checklist.md › "Putar PPT asli (native slideshow)"
- Spec: docs/superpowers/specs/2026-10-27-native-slideshow-design.md
- Changed:
  - 2026-10-31 implemented, verified on Linux with a fake engine only
  - 2026-12-05 cursor-free capture through a mirror window (plan 2026-12-05-ppt-mirror-capture.md)

### F-024 PowerPoint fallback (never black, never desktop)
- Status: windows-only
- Area: decks / playback
- Behavior:
  - If PowerPoint crashes or hangs while live, the output shows the PNG of the same slide (never black, never the desktop) with "PowerPoint is not responding..."; the slide show returns to native once PowerPoint is back (Resume PowerPoint when its session is already open).
  - The bridge is pinged every 1000 ms; 3000 ms without an answer is a hang and starts a background restart.
- Code: src/main/slideshow/manager.ts, src/main/slideshow/engine.ts, src/main/slideshow/fake-engine.ts, src/renderer/src/components/NativeNotices.tsx
- Tests:
  - src/main/slideshow/manager.test.ts
  - e2e/native.mjs › "the fallback warning appears after the engine crashed"
  - e2e/native.mjs › "after the crash the output shows the same slide's PNG"
  - e2e/native.mjs › "the slide show returns to native on the same slide"
- Manual: docs/test-checklist.md › "Putar PPT asli (native slideshow)"
- Spec: docs/superpowers/specs/2026-10-27-native-slideshow-design.md

### F-025 Edit in PowerPoint and Revert
- Status: windows-only
- Area: decks / deck menu
- Behavior:
  - Edit in PowerPoint (deck menu) opens a working copy and re-exports on every save. A save while the deck is live waits ("Changes apply when this deck leaves air.") until it leaves air or Apply now.
  - Revert returns to the imported file; `original.*` is never modified. On macOS Edit in PowerPoint is not available.
- Code: src/main/slideshow/editor.ts, src/main/import/pptx.ts, scripts/export-pptx.ps1
- Tests:
  - src/main/slideshow/editor.test.ts
  - e2e/native.mjs › "a save while live shows "Changes apply when this deck leaves air.""
  - e2e/native.mjs › "original.pptx is never modified"
- Manual: docs/test-checklist.md › "Putar PPT asli (native slideshow)"
- Spec: docs/superpowers/specs/2026-10-27-native-slideshow-design.md

### F-026 Vector and still playback
- Status: active
- Area: decks / playback
- Behavior:
  - A PDF or static deck plays Vector (drawn sharp from the PDF with pdf.js, no animations) or Still images (the PNGs); the chips say Vector and Still images. PDF is never Native. A missing playback value means Still images.
  - A page that cannot be rendered falls back to the PNG of the same slide, never black.
- Code: src/renderer/src/components/PdfLayer.tsx, src/renderer/src/pdf-render.ts, src/renderer/src/components/pdf-doc.ts, src/renderer/src/components/pdf-page.ts, src/shared/playback.ts
- Tests:
  - src/shared/playback.test.ts
  - src/renderer/src/pdf-render.test.ts
  - src/renderer/src/components/pdf-page.test.ts
  - e2e/native.mjs › "a vector deck renders a <canvas> layer on the output"
  - e2e/native.mjs › "a broken source.pdf shows the slide PNG (not black)"
- Manual: docs/test-checklist.md › "Impor"
- Spec: docs/superpowers/specs/2026-10-27-native-slideshow-design.md

### F-027 PowerPoint on macOS
- Status: active
- Area: decks / macOS
- Behavior:
  - A .pptx or .ppt is first converted to PDF in main with Microsoft PowerPoint (exports the PDF itself), else Keynote, else LibreOffice, then imported as a PDF deck. The first import asks for the Automation permission.
  - With PowerPoint for Mac on macOS 13+ the deck is stored as a PowerPoint deck and plays Native through `native/mac-ppt-bridge` (AppleScript drives a windowed slide show, the window is captured and cropped below its title bar, sound comes through ScreenCaptureKit and a Unix socket). Otherwise Vector only.
  - Known gap: PowerPoint's own playback on the Mac is not muted, so it also sounds on the macOS default output, where volume, Mute, Black and KV do not reach it. Screen & System Audio Recording permission is required. Not verified on a real Mac.
- Code: src/main/import/mac-convert.ts, src/main/slideshow/powerpoint-engine.ts, native/mac-ppt-bridge, src/main/platform.ts
- Tests:
  - src/main/import/mac-convert.test.ts
  - src/main/slideshow/powerpoint-engine-mac.test.ts
  - src/main/platform-mac.test.ts
- Manual: docs/test-checklist.md › "PowerPoint on macOS (PowerPoint / Keynote / LibreOffice)"
- Spec: docs/superpowers/specs/2026-11-26-mac-native-slideshow-design.md
- Changed:
  - 2026-11-26 PowerPoint export and Native playback on macOS added

### F-028 PowerPoint decks on Linux (LibreOffice)
- Status: active
- Area: decks / Linux
- Behavior:
  - Linux (X11, or Wayland through Xwayland) plays the same Native, Vector and Still modes through LibreOffice Impress (bridge `native/lo-bridge`, a private PulseAudio sink `pptshare_lo` for its sound, Edit in LibreOffice with a save warning).
  - On Wayland without Xwayland the app says LibreOffice slide shows need X11 and decks play Vector or Still images. A video inside a slide plays its sound but its picture is not captured.
  - Verified only on the dev machine's Linux, not end to end.
- Code: src/main/slideshow/libreoffice-engine.ts, src/main/slideshow/pulse-sink.ts, src/main/import/libreoffice.ts, native/lo-bridge, src/renderer/src/lo-sound.ts
- Tests:
  - src/main/slideshow/libreoffice-engine.test.ts
  - src/main/slideshow/pulse-sink.test.ts
  - src/main/import/libreoffice.test.ts
- Manual: docs/test-checklist.md › "Putar PPT di Linux (LibreOffice)"
- Spec: docs/superpowers/specs/2026-10-27-libreoffice-linux-design.md

### F-029 Video slides and video files
- Status: active
- Area: decks / video
- Behavior:
  - An animated page imported as a folder of `page-NN.png` + `page-NN.mp4` (drop the folder) plays once when it goes live and holds its last frame; Black or KV off shows the end frame again. Video slides carry a play mark in the strip and in Up next.
  - A single MP4, M4V, WebM, MOV or MKV file can be added directly (Add files, drag and drop, New event): one file is one deck with one video slide named after the file, with a poster from a frame near the start. Only H.264 MP4 or WebM play; anything else is refused at import with a message.
  - Audio plays on the HDMI output with an audio device choice and Mute all. A video that is not ready is never shown; the poster shows instead.
- Code: src/main/import/folder.ts, src/main/import/video-file.ts, src/main/import/grab-poster.ts, src/shared/video-file.ts, src/shared/media.ts, src/renderer/src/media-sync.ts, src/renderer/src/media-probe.ts, src/renderer/src/components/MediaBar.tsx
- Tests:
  - src/main/import/folder.test.ts
  - src/main/import/video-file.test.ts
  - src/shared/media.test.ts
  - src/renderer/src/media-sync.test.ts
  - e2e/smoke.mjs › "video slide: first frame differs from the last, then it holds"
  - e2e/smoke.mjs › "dropped folder imported as a 5-slide video deck"
  - e2e/smoke.mjs › "a video stuck pending for 3 s shows its poster, nothing plays"
- Manual: docs/test-checklist.md › "Slide video"
- Spec: docs/superpowers/specs/2026-10-09-video-slides-design.md
- Changed:
  - 2026-11-17 direct video file import (spec 2026-11-17-video-file-import-design.md)

### F-030 Image slides
- Status: active
- Area: decks / import
- Behavior:
  - A PNG, JPG, WebP, GIF, BMP or AVIF file can be added the same way; one image is one deck with one slide, converted to PNG on import (animated images keep their first frame).
- Code: src/shared/image-file.ts, src/renderer/src/import/image.ts, src/main/import/index.ts
- Tests:
  - src/renderer/src/import/image.test.ts
  - src/main/import/index.test.ts
- Manual: docs/test-checklist.md › "Impor"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

### F-031 Web decks
- Status: active
- Area: decks / web
- Behavior:
  - A deck can be a web page (Canva in present mode, YouTube, any https page) added with Add web page. Each web deck is one hidden page whose picture and sound are captured into HDMI, OMT/NDI and the operator monitor. Chips: Loading, Ready, Error, HOLD. Only http and https addresses load.
  - A page can only go on air once it is Ready (the ready gate: a captured frame has arrived); "Web page not ready" otherwise.
  - Live, a page cannot open pop-ups or ask for camera, microphone, location or notifications; downloads are cancelled; the page blocks ads and trackers (`PPT_ADBLOCK=0` turns it off). The page is one normal browser profile for the whole machine; "Sign out of all websites" is refused while a page is on air.
  - The page zoom (50% to 200%) changes the page itself, is saved per deck, and is refused while the page is live and not frozen.
  - Switching event or opening Home leaves a live web page on air. Needs the network, so it is the only part of a show that does. Known limits: a captured page has no focus (`document.hasFocus()` is false), DRM video does not play, and on Windows a page window clamped below the canvas size shows a warning above Program.
- Code: src/main/web, src/shared/web.ts, src/renderer/src/web-pages.ts, src/renderer/src/stream.ts, src/renderer/src/stream-capture.ts, src/renderer/src/components/AddWebDialog.tsx, src/renderer/src/components/WebPrecapture.tsx
- Tests:
  - src/main/web/web-host.test.ts
  - src/main/web/policy.test.ts
  - src/shared/web.test.ts
  - src/renderer/src/web-pages.test.ts
  - e2e/web.mjs › "take refused while the page is loading"
  - e2e/web.mjs › "popup refused while the page is live"
  - e2e/web.mjs › "150% zoom while frozen: innerWidth 1280"
  - e2e/web.mjs › "switching event keeps the live web page on air"
- Manual: docs/test-checklist.md › "Deck web (browser source)"
- Spec: docs/superpowers/specs/2026-10-27-web-source-design.md

### F-032 Web page HOLD
- Status: active
- Area: decks / web
- Behavior:
  - HOLD (chip HOLD, button "Resume web") starts on events only: a failed main-frame load, a crashed or unresponsive page, or an ended capture track. The output keeps the last good frame.
  - Reload, Back, Forward and Edit URL on the live page (not frozen) go to HOLD first and only then navigate, so the audience never sees a reload or an error page.
  - The operator decides: take another deck, K or B, or Resume web once the page is Ready again. HOLD never ends by itself, and K or B off is refused while the page is not Ready.
- Code: src/main/web/web-host.ts, src/main/web/host-rules.ts, src/main/state.ts, src/renderer/src/components/HoldWarning.tsx
- Tests:
  - src/main/web/web-host.test.ts
  - src/main/web/host-rules.test.ts
  - src/main/state.test.ts
  - e2e/web.mjs › "Edit URL while live goes to HOLD first"
  - e2e/web.mjs › "HOLD pauses the stream and keeps it on the output"
  - e2e/web.mjs › "B off is refused while the page has failed"
- Manual: docs/test-checklist.md › "Deck web (browser source)"
- Spec: docs/superpowers/specs/2026-10-27-web-source-design.md

### F-033 Prepare window and Interact
- Status: active
- Area: decks / web
- Behavior:
  - Prepare window (deck menu, Prepare…): a small browser (Back, Forward, Reload or Stop, Home, address field, More menu) where the operator clicks and types in the page while it is not on air or while the output is frozen; live and not frozen it refuses clicks and typing unless Interact is on.
  - View: Fit draws the whole page, 100% draws one page pixel per screen pixel and pans by drag, wheel, arrow keys or the mini-map. The window remembers its size and position per PC.
  - Interact is on by default for a page not on air and is turned on by a press on air; it goes off when the deck goes live, leaves air or Prepare closes. On air, clicks reach the audience: the banner says so and Esc turns Interact off (F6 moves to the address field). The operator monitor has the same switch on the live page.
  - Known limit: native pop-up lists (select, date pickers, autofill) are not drawn in the preview (use keyboard focus + arrow keys); a Prepare window only works for decks of the open event.
- Code: src/main/web/prepare-window.ts, src/main/web/interact.ts, src/renderer/src/PrepareView.tsx, src/renderer/src/prepare-ui.ts, src/renderer/src/use-web-interact.ts
- Tests:
  - src/main/web/interact.test.ts
  - src/main/web/prepare-window.test.ts
  - src/renderer/src/use-web-interact.test.ts
  - src/renderer/src/prepare-ui.test.ts
  - e2e/web.mjs › "Prepare input refused while the deck is live and not frozen"
  - e2e/web.mjs › "Interact on: input accepted while live and not frozen"
  - e2e/web.mjs › "the Prepare preview shows the page stream"
- Manual: docs/test-checklist.md › "Deck web (browser source)"
- Spec: docs/superpowers/specs/2026-10-27-web-source-design.md

### F-034 Web pages through WebView2 (Windows)
- Status: windows-only
- Area: decks / web
- Behavior:
  - On Windows with the WebView2 runtime the pages run in `native/web-bridge` hosting WebView2, so Google sign-in works; the window is captured with `desktopCapturer` and its sound comes through the helper's PCM pipe. Without it, or with `PPT_WEB_BACKEND=electron`, an Electron page window is used.
  - The helper window is parked outside every display so the mouse pointer is never painted into the page. A hung helper (a rejected ping in 1000 ms) is restarted and its pages reopened; after three restarts the open pages move to Electron.
  - Linux has no WebView2: Settings > "Use Chrome for web pages" (default off, applies after a restart) drives the PC's non-Snap Chrome through `native/web-bridge-linux`, and "Sign in to Google" opens Chrome on the Bridgecast profile. The personal Chrome profile is never touched.
- Code: src/main/web/webview2-backend.ts, src/main/web/web-engine-supervisor.ts, src/main/web/web-engine.ts, src/main/web/backend-choice.ts, src/main/web/linux-browser.ts, src/main/web/chrome-signin.ts, src/main/web/fake-web-engine.ts, native/web-bridge, native/web-bridge-linux, src/renderer/src/components/WebChromeSection.tsx
- Tests:
  - src/main/web/web-engine-supervisor.test.ts
  - src/main/web/backend-choice.test.ts
  - src/main/web/webview2-runtime.test.ts
  - e2e/web-bridge.mjs › "helper killed while on air: HOLD"
  - e2e/web-bridge.mjs › "the supervisor restarted the helper"
- Manual: docs/test-checklist.md › "Deck web di WebView2 (Windows, helper `web-bridge`)"
- Spec: docs/superpowers/specs/2026-10-27-web-source-design.md
- Changed:
  - 2026-11-17 WebView2 backend added (plan 2026-11-17-webview2-web-bridge.md)

## Library and events

### F-035 Events, tabs and the on-air event
- Status: active
- Area: operator / header
- Behavior:
  - Open events are a tab list in the header (up to 8) with an icon-only live tag on the on-air tab; New opens the New event dialog. There is no Event menu.
  - Tabs and Home never change the output, including the canvas and the KV: the on-air event's tab cannot be closed (no ×, Delete and middle click are ignored) and is reopened if it goes missing. The air event changes only when a slide, KV or web page of another event is taken.
  - The app always starts on Home with no event tab open. The Home button only opens Home; a tab, an event card or "Back to console" switches back to the console.
  - A tab shows its full name in a tooltip. Overflowing tabs collapse.
- Code: src/renderer/src/components/EventTabs.tsx, src/renderer/src/open-tabs.ts, src/renderer/src/components/tab-overflow.ts, src/renderer/src/components/Header.tsx, src/renderer/src/App.tsx
- Tests:
  - src/renderer/src/open-tabs.test.ts
  - src/renderer/src/components/tab-overflow.test.ts
  - e2e/smoke.mjs › "the live tab has no × button"
  - e2e/smoke.mjs › "Delete on the live tab leaves the tab and the output alone"
  - e2e/smoke.mjs › "output stays LIVE after switching event"
  - e2e/web.mjs › "Home and Delete on the air event tab leave shown, canvas and take unchanged"
- Manual: docs/test-checklist.md › "Home dan tab event (Windows)"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
- Changed:
  - 2026-11-06 Off air and the live tab (plan 2026-11-06-off-air-and-live-tab.md)
  - 2026-11-17 the app always starts on Home; the Home button only opens Home

### F-036 Home
- Status: active
- Area: operator / Home
- Behavior:
  - Event browser with Recent (last-opened time), All and Archive, search, filter and grid or list view; Archive and Unarchive in the card menu. A first run opens on Home with the Welcome hero and a Getting started checklist.
  - When something is on air Home shows an on-air banner (Back to console is primary, New event is outline, Off air asks for confirmation).
- Code: src/renderer/src/components/Home.tsx, src/renderer/src/home.ts, src/renderer/src/components/GettingStarted.tsx, src/renderer/src/components/BrandMark.tsx
- Tests:
  - src/renderer/src/home.test.ts
  - e2e/smoke.mjs › "a first run opens on Home, not the console"
  - e2e/smoke.mjs › "Home shows the Getting started checklist"
  - e2e/smoke.mjs › "Home shows the on-air banner"
- Manual: docs/test-checklist.md › "Home dan tab event (Windows)"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

### F-037 New event and per-event outputs
- Status: active
- Area: operator / New event dialog
- Behavior:
  - The dialog has a name, a Canvas list (Default, the presets, Match HDMI display, Custom size) and three Outputs switches (HDMI, OMT, NDI) that start from what is on now on this PC.
  - The canvas is the event's override. The outputs are saved per event (`EventMeta.outputs`) and applied to this PC's output settings when the event becomes the air event: at once when nothing else owns the output, otherwise at its first take. A switch flipped in the Output panel is remembered by the event that owns the output. HDMI that cannot turn on stays off and the event keeps its wish.
  - Escape cancels (no event created); Enter creates.
- Code: src/renderer/src/components/NewEventDialog.tsx, src/renderer/src/new-event.ts, src/shared/event-outputs.ts
- Tests:
  - src/renderer/src/new-event.test.ts
  - src/shared/event-outputs.test.ts
  - e2e/smoke.mjs › "Escape cancels the new event (no event created, selection kept)"
- Manual: docs/test-checklist.md › "Library dan event"
- Spec: docs/superpowers/specs/2026-10-27-canvas-audio-levels-design.md
- Changed:
  - 2026-11-17 Canvas list and Outputs switches added (asked for by the user); HDMI switching by an event is not verified with a real second display

### F-038 Deck menu, rename and order
- Status: active
- Area: operator / Decks panel
- Behavior:
  - The three-dots deck menu has Rename, Move up, Move down, Display mode, Sound…, Add section, Prepare… and Remove. F2 renames, Escape cancels, an empty name is refused with a message. Alt+ArrowUp and Alt+ArrowDown reorder the focused deck and keep focus; the order is saved at once ("Order saved").
  - Deck rows animate when a deck moves unless reduced motion is on.
- Code: src/renderer/src/components/DeckPanel.tsx, src/renderer/src/components/deck-row.ts, src/renderer/src/components/StatusTag.tsx
- Tests:
  - src/renderer/src/components/deck-row.test.ts
  - e2e/smoke.mjs › "Alt+ArrowDown reorders the focused deck"
  - e2e/smoke.mjs › "F2 opens rename, Escape cancels it"
  - e2e/smoke.mjs › "an empty name is refused with a message"
- Manual: docs/test-checklist.md › "Library dan event"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

## Settings

### F-039 Settings dialog
- Status: active
- Area: operator / Settings
- Behavior:
  - The gear in the header opens Settings: Appearance, Sound, Clicker, Output-related machine settings and About. Settings and the library are stored locally per machine.
  - A change is saved and still there after the dialog is closed and opened again, and after a restart.
  - The theme (Light, Dark, Auto) lives in Settings only. The default follows the OS setting (decided 2026-10-30); the accent colour is chosen from six soft presets (soft orange is the default).
  - Light and dark both keep high-contrast text; state is shown by text and shape, not colour alone (red only for on-air tallies, amber for "next").
  - UI language is English.
- Code: src/renderer/src/components/SettingsDialog.tsx, src/renderer/src/components/AppearanceSection.tsx, src/renderer/src/appearance.ts, src/renderer/src/theme.ts, src/main/settings.ts, src/shared/settings.ts
- Tests:
  - src/main/settings.test.ts
  - src/renderer/src/appearance.test.ts
  - e2e/smoke.mjs › "theme persists after reload"
  - e2e/smoke.mjs › "Settings keep a changed value after the dialog is closed and opened again"
- Manual: docs/test-checklist.md › "Jendela operator yang didesain ulang (Windows)"
- Spec: docs/superpowers/specs/2026-12-03-ui-library-design.md
- Changed:
  - 2026-10-30 default theme follows the OS; accent colour selectable
  - 2026-12-05 the header has no Light/Dark switch; the theme lives in Settings

## Clicker

### F-040 Clicker keys in the background
- Status: active
- Area: clicker
- Behavior:
  - With Settings > Clicker on (default) and something on air, the picked clicker keys (default PageDown, Right, Down = Next; PageUp, Left, Up = Prev; B, ".", F5, Esc = Black, off by default) drive the Program while another app has focus. Off air (STANDBY) the keys belong to other apps.
  - Elsewhere than Windows, and as fallback, the keys come from global shortcuts that some apps can still bypass.
- Code: src/main/clicker.ts, src/shared/clicker.ts, src/renderer/src/components/ClickerSection.tsx
- Tests:
  - src/main/clicker.test.ts
  - src/shared/clicker.test.ts
  - e2e/clicker.mjs › "off air in the background: keys are not claimed"
- Manual: docs/test-checklist.md › "Clicker saat Bridgecast di latar belakang (Windows)"
- Spec: docs/superpowers/specs/2026-11-29-exclusive-clicker-keys-design.md

### F-041 Exclusive clicker keys (Windows keyboard hook)
- Status: windows-only
- Area: clicker
- Behavior:
  - On Windows the picked keys are taken from every other app by a keyboard hook (`native/key-bridge`, a C# helper); injected keys from vendor clicker software are included. They are not taken while an app running as administrator is focused. If the helper is missing or fails the app falls back to global shortcuts.
  - Tests only cover the fake hook (`PPT_KEY_HOOK_FAKE`, only with `PPT_OUTPUT_DUMP`).
- Code: src/main/key-hook.ts, src/main/clicker.ts, native/key-bridge
- Tests:
  - src/main/key-hook.test.ts
  - src/main/clicker.test.ts
- Manual: docs/test-checklist.md › "Tombol clicker eksklusif (Windows, 2026-11-29)"
- Spec: docs/superpowers/specs/2026-11-29-exclusive-clicker-keys-design.md
- Changed:
  - 2026-11-29 exclusive keys through a hook added

### F-042 Clicker chip
- Status: active
- Area: operator / header
- Behavior:
  - The header chip says Clicker, Keys taken, Keys free or Clicker off, and one click turns the feature off or on. A failed switch shows its error in the label, not only in the tooltip. A mouse click leaves no focus behind, so the next Space is still Next.
- Code: src/renderer/src/components/ClickerChip.tsx, src/renderer/src/components/clicker-view.ts, src/renderer/src/components/useClickerStatus.ts
- Tests:
  - src/renderer/src/components/clicker-view.test.ts
  - e2e/smoke.mjs › "one click on the clicker chip turns the clicker off"
  - e2e/smoke.mjs › "a second click on the clicker chip turns the clicker back on"
- Manual: docs/test-checklist.md › "Clicker saat Bridgecast di latar belakang (Windows)"
- Spec: docs/superpowers/specs/2026-11-29-exclusive-clicker-keys-design.md

## Layout and dock

### F-043 Dockable layout
- Status: active
- Area: operator / console
- Behavior:
  - The console is a set of panels the operator drags into any place, stacks as tabs, resizes by their edges, pops out into their own window and closes. Panel names: Program, Decks, Slide strip, Up next, Deck settings, Notes, Audio. Program is locked: no tab, cannot be closed, moved, popped out or hidden, and nothing dropped on it stacks with it.
  - A panel has no X on its tab; its header has Pop out (Dock back in a pop-out) and one Close; a closed panel returns from View > Panels. A reopened Decks or Slide strip comes back at its default size.
  - Default layout looks like the old console. A layout change never touches the Program, HOLD, what is on air or the sound.
  - The three fixed columns and their splitters are gone.
- Code: src/renderer/src/dock, src/renderer/src/components/ViewMenu.tsx, src/renderer/src/layout.ts, src/renderer/src/styles/dock.css
- Tests:
  - src/renderer/src/dock/panels.test.ts
  - src/renderer/src/dock/panel-components.test.ts
  - src/renderer/src/dock/resize.test.ts
  - src/renderer/src/layout.test.ts
  - e2e/dock.mjs › "moving a sash marks it modified"
- Manual: docs/test-checklist.md › "Dockable layout dan pop-out (Windows)"
- Spec: docs/superpowers/specs/2026-11-28-dockable-layout-design.md
- Changed:
  - 2026-12-03 dockable layout replaces the three columns (plan 2026-11-28-dockable-layout.md)

### F-044 Layout presets and saved layouts
- Status: active
- Area: operator / View menu
- Behavior:
  - Presets Default, Audio and Compact; the operator saves the current layout under a name (1 to 40 characters, preset names reserved), saves changes to it, renames and deletes it. The screen keeps its last layout and open pop-outs across restarts.
  - Choosing another layout while the current one has unsaved changes asks Save as or Discard (a change of the active tab is not a change). Deleting the active saved layout, or a layout that can no longer be read at start, shows "Default (modified)".
  - Reset layout (View, with a confirm) puts back the layout the screen started from and closes pop-outs. A layout from a newer version is read-only; an unreadable one is listed as broken and can only be deleted.
- Code: src/renderer/src/dock/saved-layouts.ts, src/renderer/src/dock/use-layouts.tsx, src/renderer/src/dock/layout-saver.ts, src/renderer/src/components/LayoutDialog.tsx, src/renderer/src/dock/panels.ts
- Tests:
  - src/renderer/src/dock/saved-layouts.test.ts
  - src/renderer/src/dock/layout-saver.test.ts
  - e2e/layouts.mjs › "menu order: Layouts, presets, Save as, Save changes, Rename, Delete, Panels, Reset"
- Manual: docs/test-checklist.md › "Dockable layout dan pop-out (Windows)"
- Spec: docs/superpowers/specs/2026-11-28-dockable-layout-design.md

### F-045 Pop-out windows
- Status: windows-only
- Area: operator / console
- Behavior:
  - A panel can pop out into its own window (for example Audio on a second monitor). A pop-out keeps working with the keyboard (Space, arrows, F B K N D, clicker) and keeps updating (meters move) when the main window is minimised. Files dropped on a pop-out are ignored.
  - A key pressed in a pop-out is ignored while a dialog (Settings, New event, a layout dialog) is open in the main window; the clicker still steps.
  - Main allows only `popout.html` in `setWindowOpenHandler`. A pop-out placed on the display chosen for HDMI sits behind Program while HDMI is on; bring the panel back through View > Panels.
  - Not run on Windows with real second monitors.
- Code: src/main/popout-policy.ts, src/renderer/src/dock/popout-window.ts, src/renderer/src/operator-windows.ts, src/renderer/src/dock/ConsoleContext.tsx
- Tests:
  - src/main/popout-policy.test.ts
  - src/renderer/src/operator-windows.test.ts
  - src/renderer/src/dock/window-safety.test.ts
  - e2e/popout.mjs › "Program group: header hidden, no tab, no buttons"
- Manual: docs/test-checklist.md › "UI library: pop-out, skala dan sentuh (Windows)"
- Spec: docs/superpowers/specs/2026-11-28-dockable-layout-design.md

## Update and tour

### F-046 First-run tour
- Status: active
- Area: operator / first run
- Behavior:
  - With no events yet, a tour opens once: three cards (what Bridgecast is, the output states, the first step), then three spotlights on New event, Add files and Add web page. Skip or Escape ends it for this machine; Settings > About > Show the tour again replays it. An install that already has events never sees it.
  - While it is open it owns the keys: Space, arrows, F, B, K and N do nothing to the Program.
- Code: src/renderer/src/components/AppTour.tsx, src/renderer/src/app-tour.ts, src/renderer/src/tutorial.ts
- Tests:
  - src/renderer/src/app-tour.test.ts
  - src/renderer/src/tutorial.test.ts
  - e2e/tour.mjs › "first run opens the tour on card 1"
- Manual: docs/test-checklist.md › "Persiapan"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
- Changed:
  - 2026-11-06 first-run tour added (plan 2026-11-06-app-tour.md)

### F-047 Auto-update
- Status: windows-only
- Area: operator / header, Settings > About
- Behavior:
  - Bridgecast checks GitHub for a newer stable release at start and every 6 h, silently on failure. A header chip, a popover and a Settings > About block announce the version and its plain release notes. A version can be skipped, also after its download. `BRIDGECAST_NO_UPDATE_CHECK=1` switches the check off; dev builds and macOS show no update UI.
  - The update downloads by itself while nothing is on air (a version found during a show waits) and installs when Bridgecast is closed with nothing on air. "Restart and install" is refused while anything is on air, and closing the app while on air never installs.
  - A Linux `.deb` install updates the same way and installs with `dpkg` (asks for the administrator password). `.deb` installs of 0.1.4 or older need one manual install first.
  - Verified with a fake engine only; the real download, hash check and NSIS or AppImage install are unverified on Windows.
- Code: src/main/updater, src/shared/update.ts, src/renderer/src/update-ui.ts, src/renderer/src/components/UpdateBanner.tsx, src/renderer/src/components/ReleaseNotes.tsx
- Tests:
  - src/main/updater/manager.test.ts
  - src/shared/update.test.ts
  - src/renderer/src/update-ui.test.ts
  - e2e/update.mjs › "the update downloads by itself and the action becomes Restart and install"
- Manual: docs/test-checklist.md › "Auto-update (Windows and Linux AppImage)"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
- Changed:
  - 2026-11-16 auto-update added (plan 2026-11-16-auto-update.md)
  - 2026-11-17 downloads and installs without operator action; Linux .deb supported

## Platform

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
