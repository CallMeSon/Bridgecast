# Workspace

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

### F-043 Dockable layout
- Status: active
- Area: operator / console
- Behavior:
  - The console is a set of panels the operator drags between slots, stacks as tabs, resizes by their edges, pops out into their own window and closes. Panel names: Program, Decks, Slide strip, Up next, Deck settings, Notes, Audio. Program is locked: no tab, cannot be closed, moved, popped out or hidden, and nothing dropped on it stacks with it.
  - The screen is always one of five templates: three columns (side, Program, side), each side holding one or two cells, and at most one timeline, under the Program or as a full-width bottom bar. T4 and T5 are the shape without a timeline at different widths. A drag shows only the drop zones that keep a template: no column at a window or panel edge, no third cell in a side, no second timeline, nothing above or on the Program.
  - A side with no panels (closed or popped out) keeps its column as an empty placeholder at the same width; dividers resize and never change the shape.
  - A panel has no X on its tab; its header has Pop out (Dock back in a pop-out) and one Close; a closed panel returns from its checkbox in the Layout dialog, into the slot it belongs to. A reopened Slide strip comes back at its default size.
  - Default layout looks like the old console. A layout change never touches the Program, HOLD, what is on air or the sound.
  - The three fixed columns and their splitters are gone.
- Code: src/renderer/src/dock, src/renderer/src/components/ViewMenu.tsx, src/renderer/src/layout.ts, src/renderer/src/styles/dock.css
- Tests:
  - src/renderer/src/dock/panels.test.ts
  - src/renderer/src/dock/templates.test.ts
  - src/renderer/src/dock/panel-components.test.ts
  - src/renderer/src/dock/resize.test.ts
  - src/renderer/src/layout.test.ts
  - e2e/dock.mjs › "moving a sash marks it modified"
  - e2e/dock.mjs › "an emptied side keeps its column"
  - e2e/dock.mjs › "drag allowed: a second cell under Decks"
  - e2e/dock.mjs › "drag refused: a third cell on the right"
- Manual: docs/test-checklist.md › "Dockable layout dan pop-out (Windows)"
- Spec: docs/superpowers/specs/2026-11-28-dockable-layout-design.md
- Changed:
  - 2026-12-03 dockable layout replaces the three columns (plan 2026-11-28-dockable-layout.md)
  - 2026-12-10 the dock only takes the owner's five templates; approved by owner (side columns hold one or two cells each)

### F-044 Layout presets and saved layouts
- Status: active
- Area: operator / Layout dialog (View chip)
- Behavior:
  - The View chip opens the Layout dialog: layout select (presets and saved), Save as, Manage (Save changes, Rename, Delete), a live preview of the slots, Timeline (Under Program or Full width), a checkbox per panel (six; Program is not listed), Reset layout, Cancel and Done. Changes apply at once; Cancel and Escape restore the layout from when the dialog opened; a click outside does nothing.
  - Presets Default and Audio; the operator saves the current layout under a name (1 to 40 characters, preset names reserved), saves changes to it, renames and deletes it. The screen keeps its last layout and open pop-outs across restarts.
  - Choosing another layout while the current one has unsaved changes asks Save as or Discard (a change of the active tab is not a change). Deleting the active saved layout, or a layout that can no longer be read at start, shows "Default (modified)".
  - A stored or saved layout that matches no template is repaired to the closest one on load, with every panel kept; stored entries are never deleted by the repair.
  - Reset layout (in the dialog, with a confirm) puts back the layout the screen started from and closes pop-outs. A layout from a newer version is read-only; an unreadable one is listed as broken and can only be deleted.
- Code: src/renderer/src/dock/saved-layouts.ts, src/renderer/src/dock/use-layouts.tsx, src/renderer/src/dock/layout-saver.ts, src/renderer/src/components/LayoutDialog.tsx, src/renderer/src/components/ViewMenu.tsx, src/renderer/src/dock/panels.ts, src/renderer/src/dock/templates.ts
- Tests:
  - src/renderer/src/dock/saved-layouts.test.ts
  - src/renderer/src/dock/layout-saver.test.ts
  - e2e/layouts.mjs › "the select lists the presets"
  - e2e/dock.mjs › "Cancel restores the layout from when it opened"
- Manual: docs/test-checklist.md › "Dockable layout dan pop-out (Windows)"
- Spec: docs/superpowers/specs/2026-11-28-dockable-layout-design.md
- Changed:
  - 2026-12-10 the View menu is the Layout dialog; Compact preset removed, approved by owner

### F-045 Pop-out windows
- Status: windows-only
- Area: operator / console
- Behavior:
  - A panel can pop out into its own window (for example Audio on a second monitor). A pop-out keeps working with the keyboard (Space, arrows, F B K N D, clicker) and keeps updating (meters move) when the main window is minimised. Files dropped on a pop-out are ignored.
  - A key pressed in a pop-out is ignored while a dialog (Settings, New event, a layout dialog) is open in the main window; the clicker still steps.
  - Main allows only `popout.html` in `setWindowOpenHandler`. A pop-out placed on the display chosen for HDMI sits behind Program while HDMI is on; bring the panel back through its checkbox in the Layout dialog.
  - Not run on Windows with real second monitors.
- Code: src/main/popout-policy.ts, src/renderer/src/dock/popout-window.ts, src/renderer/src/operator-windows.ts, src/renderer/src/dock/ConsoleContext.tsx
- Tests:
  - src/main/popout-policy.test.ts
  - src/renderer/src/operator-windows.test.ts
  - src/renderer/src/dock/window-safety.test.ts
  - e2e/popout.mjs › "Program group: header hidden, no tab, no buttons"
- Manual: docs/test-checklist.md › "UI library: pop-out, skala dan sentuh (Windows)"
- Spec: docs/superpowers/specs/2026-11-28-dockable-layout-design.md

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
