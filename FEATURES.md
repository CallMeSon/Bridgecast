# FEATURES

The inventory of everything an operator can see or use in Bridgecast, split by area under `docs/features/`. `npm run check:features` (and CI, step "Feature inventory") validates this index and every area file: every entry is complete, every path exists, every `auto` or `Tests` e2e reference matches a literal `check(...)` message, every `manual` heading exists in `docs/test-checklist.md`, and acceptance criteria & tags follow the rules.

Specs: `docs/superpowers/specs/2026-12-08-dev-workflow-design.md` (5.1 to 5.3) and `docs/superpowers/specs/2026-12-09-acceptance-criteria-design.md` (4.1 to 4.4).

| ID | Title | Status | Area file |
| --- | --- | --- | --- |
| F-000 | Never on screen | active | docs/features/never-on-screen.md |
| F-001 | Transport bar | active | docs/features/show-control.md |
| F-002 | Tally and Program state | active | docs/features/show-control.md |
| F-003 | Next and Prev | active | docs/features/show-control.md |
| F-004 | Freeze | active | docs/features/show-control.md |
| F-005 | Black | active | docs/features/show-control.md |
| F-006 | Key visual (KV) | active | docs/features/show-control.md |
| F-007 | Deck jumps (D and Shift+D) | active | docs/features/show-control.md |
| F-008 | Sections | active | docs/features/show-control.md |
| F-009 | Auto advance | active | docs/features/show-control.md |
| F-010 | Off air | active | docs/features/show-control.md |
| F-011 | Info and Slide strip | active | docs/features/show-control.md |
| F-012 | Errors name the problem and the recovery | active | docs/features/show-control.md |
| F-013 | HDMI output | active | docs/features/output.md |
| F-014 | Canvas size | active | docs/features/output.md |
| F-015 | Fit, Fill and Stretch | active | docs/features/output.md |
| F-016 | OMT network output | active | docs/features/output.md |
| F-017 | NDI network output | windows-only | docs/features/output.md |
| F-018 | Deck and master volume | active | docs/features/sound.md |
| F-019 | Sound devices and routes | windows-only | docs/features/sound.md |
| F-020 | Audio mixer and level meter | windows-only | docs/features/sound.md |
| F-021 | Program zoom and pan | active | docs/features/output.md |
| F-022 | Import and library | active | docs/features/decks.md |
| F-023 | Native PowerPoint slide show | windows-only | docs/features/decks.md |
| F-024 | PowerPoint fallback (never black, never desktop) | windows-only | docs/features/decks.md |
| F-025 | Edit in PowerPoint and Revert | windows-only | docs/features/decks.md |
| F-026 | Vector and still playback | active | docs/features/decks.md |
| F-027 | PowerPoint on macOS | active | docs/features/decks.md |
| F-028 | PowerPoint decks on Linux (LibreOffice) | active | docs/features/decks.md |
| F-029 | Video slides and video files | active | docs/features/decks.md |
| F-030 | Image slides | active | docs/features/decks.md |
| F-031 | Web decks | active | docs/features/web-decks.md |
| F-032 | Web page HOLD | active | docs/features/web-decks.md |
| F-033 | Prepare window and Interact | active | docs/features/web-decks.md |
| F-034 | Web pages through WebView2 (Windows) | windows-only | docs/features/web-decks.md |
| F-035 | Events, tabs and the on-air event | active | docs/features/events.md |
| F-036 | Home | active | docs/features/events.md |
| F-037 | New event and per-event outputs | active | docs/features/events.md |
| F-038 | Deck menu, rename and order | active | docs/features/decks.md |
| F-039 | Settings dialog | active | docs/features/workspace.md |
| F-040 | Clicker keys in the background | active | docs/features/clicker.md |
| F-041 | Exclusive clicker keys (Windows keyboard hook) | windows-only | docs/features/clicker.md |
| F-042 | Clicker chip | active | docs/features/clicker.md |
| F-043 | Dockable layout | active | docs/features/workspace.md |
| F-044 | Layout presets and saved layouts | active | docs/features/workspace.md |
| F-045 | Pop-out windows | windows-only | docs/features/workspace.md |
| F-046 | First-run tour | active | docs/features/workspace.md |
| F-047 | Auto-update | windows-only | docs/features/workspace.md |
| F-048 | HDMI desktop guard (Linux GNOME) | active | docs/features/output.md |
| F-049 | Preview switch | active | docs/features/show-control.md |
| F-050 | Warning before the console closes on air | active | docs/features/workspace.md |
| F-051 | Bridgecast player: the choice and what looks different | windows-only | docs/features/decks.md |
