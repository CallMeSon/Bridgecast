<!-- acceptance: required -->

# Workspace

### F-039 Settings page
- Status: active
- Area: operator / Settings
- Acceptance:
  - AC-039.1 Given the operator window, when the gear in the header (aria-label "Settings") is
    pressed, then the Settings page opens under the header on the part open last (Appearance the
    first time after start), the gear is pressed (grey button, orange icon) and no event tab is
    marked; the on-air mark and Off air stay. [auto-blocked: #18]
  - AC-039.2 Given the Settings page, then a side menu lists the parts by group: App (Appearance,
    Header buttons, Shortcuts and clicker), Show (Sound, PowerPoint files), Web (Web pages on
    Linux with Chrome support, Website accounts), About (Updates and version). A part this
    computer does not have is left out. The open part is marked; ArrowUp and ArrowDown move
    through the menu. [auto-blocked: #18]
  - AC-039.3 Given Settings is open, when "Back to app", the gear or Escape is pressed, then the
    view from before returns and the focus goes to the gear. Escape clears a search first and
    closes an open list or dialog first. Home, an event tab and New in the header work as always
    and leave Settings. [auto-blocked: #18]
  - AC-039.4 Given the Theme segment, then its options are Auto, Light and Dark with the hint "Auto
    follows Windows."; with nothing saved Auto is chosen and the theme follows the OS light/dark
    setting live, while Light or Dark overrides it.
    [manual: test-checklist › "Jendela operator yang didesain ulang (Windows)"]
  - AC-039.5 Given the Theme segment, when Light is chosen, then the root's data-theme is light at
    once. [auto: smoke › "theme toggles to light"]
  - AC-039.6 Given Light was chosen, when the operator window reloads, then data-theme is still
    light. [auto: smoke › "theme persists after reload"]
  - AC-039.7 Given the theme was changed and Settings closed, when it is opened again, then the
    Theme segment shows Light selected.
    [auto: smoke › "Settings keep a changed value after the page is closed and opened again"]
  - AC-039.8 Given the operator header, then it has no theme switch: Auto, Light and Dark are
    chosen only in Settings. [auto: smoke › "the header has no theme switch"]
  - AC-039.9 Given the Accent swatches, then there are six in the order Orange, Violet, Blue, Rose,
    Amber and Custom; with nothing saved Orange is chosen. [none]
  - AC-039.10 Given the Accent swatches, when one is clicked, then data-accent changes and the
    choice is still there after a reload. [auto-blocked: #18]
  - AC-039.11 Given Custom is chosen, then a colour input appears; a valid colour is stored as
    lower-case #rrggbb and sets --accent, --accent-fill, --accent-ink and --on-accent on the root.
    [auto-blocked: #18]
  - AC-039.12 Given any preset or custom accent, in both themes, then its ink reaches at least
    4.5:1 on the panel, the text on its fill at least 4.5:1, and the ring at least 3:1; a custom
    colour is mixed in small steps until it does. [none]
  - AC-039.13 Given focus is in the accent swatch grid, when an arrow key is pressed, then the
    selection moves circularly through the six swatches and the focus follows it. [none]
  - AC-039.14 Given the Reduce motion switch, when it is turned on, then data-reduce-motion is set
    on the root and the choice survives a reload; off removes it. [auto-blocked: #18]
  - AC-039.15 Given a setting changed in Settings (clicker keys, sound route, import format,
    header buttons, ...), then it counts at once, settings.json holds it and it is still there
    after a restart. [auto-blocked: #18]
  - AC-039.16 Given settings.json is missing, corrupt or holds invalid fields, then the app starts
    without an error: each invalid field reads its default and unknown keys are dropped. [none]
  - AC-039.17 Given a small window, then the page stays inside it and the open part scrolls.
    [auto-blocked: #18]
  - AC-039.19 Given Updates and version, then it shows the app version and "From slide to screen,
    live." [auto-blocked: #18]
  - AC-039.20 Given Settings > Updates and version, when "Show the tour again" is pressed, then the first-run
    tour reopens. [auto-blocked: #20]
  - AC-039.21 Given both themes and Windows high contrast mode, then LIVE, FROZEN, BLACK, KV and
    NEXT stay readable by icon and word, not colour alone, and red appears only on on-air tallies
    and amber only on next.
    [manual: test-checklist › "Jendela operator yang didesain ulang (Windows)"]
  - AC-039.22 Given every screen of the app, then all user-facing text is English. [none]
  - AC-039.23 (Windows) Given the Rust app on Windows, then Settings has the part "Website
    accounts" (left out in the Electron app and on Linux), with an
    account dropdown for the account in use, "Log in…", a menu with Rename, Log out and Remove for
    the selected account, and "Add account" (up to 10 accounts). [none]
  - AC-039.24 Given any control of the app reached with the keyboard, then a 1.5 px line in the
    focus ring colour lies on its own edge in place of its border, nothing moves, and it has at
    least 3:1 against what is beside it; destructive controls use the error ring, filled controls
    keep a 1 px gap inside it, link buttons and slider thumbs carry it outside. After a mouse press
    it stays off buttons; text fields show it always. [auto: focus › "every kind of control shows the focus line on its own edge"]
  - AC-039.25 Given text in the search field, then the rows of all parts whose part name, title or
    description hold every word show under their part name and work there; a part name opens the
    part, no menu entry is marked, and with no match the page says "No settings match" with
    "Clear search". [auto-blocked: #18]
  - AC-039.26 Given a window below 1024 px, then one select with the parts and the search stand
    for the side menu. [auto-blocked: #18]
  - AC-039.27 Given a show on air and Settings open, then the clicker keys still work for Next,
    Previous and Black, and F, K, N and D do nothing. No key steps while typing or while a list,
    menu or dialog is open; Space and Enter belong to the focused control, and arrows belong to
    the side menu and the choices when they have the keyboard focus. Page keys always step. After
    a mouse press the menu, the choices and the lists do not keep the focus. [auto-blocked: #18]
  - AC-039.28 Given Settings opens, closes or changes part, then nothing changes on any output.
    [auto-blocked: #18]
- Code: src/renderer/src/components/SettingsPage.tsx, src/renderer/src/components/settings-parts.ts, src/renderer/src/components/settings-search.ts, src/renderer/src/components/settings-keys.ts, src/renderer/src/components/AppearanceSection.tsx, src/renderer/src/components/WebAccountsSection.tsx, src/renderer/src/appearance.ts, src/renderer/src/theme.ts, src/main/settings.ts, src/shared/settings.ts
- Tests:
  - e2e/focus.mjs
  - src/main/settings.test.ts
  - src/renderer/src/appearance.test.ts
  - src/renderer/src/components/settings-search.test.ts
  - src/renderer/src/components/settings-keys.test.ts
  - e2e/smoke.mjs › "theme persists after reload"
  - e2e/smoke.mjs › "Settings keep a changed value after the page is closed and opened again"
  - e2e/settings.mjs › "the gear opens the last part again"
  - e2e/settings.mjs › "search finds a setting of another part"
  - e2e/settings.mjs › "Escape clears the search first"
  - e2e/settings.mjs › "PageDown in Settings steps the show on air"
  - e2e/settings.mjs › "opening and closing Settings leaves the air"
- Manual: docs/test-checklist.md › "Jendela operator yang didesain ulang (Windows)"
- Spec: docs/superpowers/specs/2026-12-03-ui-library-design.md
- Changed:
  - 2026-10-30 default theme follows the OS; accent colour selectable
  - 2026-12-05 the header has no Light/Dark switch; the theme lives in Settings
  - 2027-01-01 (owner) one thin keyboard focus line on the control's own edge, the same for every control
  - 2027-01-01 (owner) Settings is a page under the header with parts, a search and the clicker keys, not a dialog; the "Header buttons" menu is a part of it

### F-043 Dockable layout
- Status: active
- Area: operator / console
- Acceptance:
  - AC-043.1 Given the console, then it has seven panels named Program, Decks, Slide strip, Up
    next, Deck settings, Notes and Audio, and only Program is locked. [auto-blocked: #17]
  - AC-043.2 Given the Program panel, then it has no tab header, no Pop out and no Close button,
    it cannot be dragged and nothing dropped on it stacks with it. [auto-blocked: #17]
  - AC-043.3 Given a stored layout where Program is hidden, shares a group with another panel,
    sits in a pop-out or is under a maximized group, then it is repaired: Program is alone,
    visible, the active tab, in the grid and never in a pop-out. [none]
  - AC-043.4 (removed 2026-12-10, approved by owner) The Program row in the View menu; the Layout
    dialog does not list Program (AC-044.18). [none]
  - AC-043.5 Given a panel tab, then it shows no close X (no middle-click close either); the
    group header has one Close and Pop out in the main window (Dock back in a pop-out).
    [auto-blocked: #17]
  - AC-043.6 Given a closed panel, when the Layout dialog is opened, then its checkbox is
    unticked; ticking it puts the panel back into the slot it belongs to.
    [auto-blocked: #17]
  - AC-043.7 Given Decks or Slide strip was closed and reopened, then it comes back at its
    previous size and the other side panels keep theirs (±2 px). [auto-blocked: #17]
  - AC-043.8 Given a fresh install at 1440×900, then Default looks like the old console (Decks
    left, Program centre with the strip under it, Info above Deck settings, Notes and Audio
    right) with columns 288, 800 and 352 px and a 208 px strip. [auto-blocked: #17]
  - AC-043.9 Given the presets, then Audio puts the Audio panel in Program's row at 420 px (360
    px under a 1280-wide window). [none]
  - AC-043.10 Given the console, then a window resize alone does not mark the layout modified and
    a change of active tab is not a change either, while moving a sash does; the sizes and the
    modified mark survive a restart. [auto-blocked: #17]
  - AC-043.11 Given a layout change, then it is written 400 ms after the last change, and a
    change right before the window closes is still saved. [auto-blocked: #17]
  - AC-043.12 Given a deck is on air and frozen, when Reset layout runs, then the Program session
    (on air, frozen, position) is unchanged. [auto-blocked: #17]
  - AC-043.13 Given the working layout is unreadable, has no Program, names a ghost panel or a
    source that no longer exists, then the console starts with every real panel once and Program
    on screen, falling back to the source preset or Default. [auto-blocked: #17]
  - AC-043.14 Given the old three-column storage (panel-layout sizes and panel-tab), then the
    sizes and the active tab carry into Default, which starts unmodified. [auto-blocked: #17]
  - AC-043.15 Given the Layout chip, then it is 36×36 and icon only with the name "Layout", and its
    tooltip reads "View: <layout name>", with "(modified)" when the layout changed.
    [auto-blocked: #17]
  - AC-043.16 Given Reset layout, then a question reads "Reset the layout? Pop-out windows close
    and panels return to where this layout puts them."; Cancel changes nothing, Reset puts the
    source layout back unmodified. [auto-blocked: #17]
  - AC-043.17 Given focus on the Program tab, then Delete and Backspace do not close Program; on
    any tab, arrows, Home, End, Enter and Space stay with the tab and never step the Program;
    with Ctrl, Alt or Meta they pass through. [auto-blocked: #16] [auto-blocked: #15]
  - AC-043.18 Given a window resize followed at once by a real change (a closed panel or a sash
    drag), then the layout is modified; a pure resize leaves it unmodified. [auto-blocked: #17]
  - AC-043.19 (removed 2026-12-11, approved by owner) The earlier minimum widths (Program 420 px, side panels 200 px). [none]
  - AC-043.20 Given the console, then a panel resizes by its edges and can be dropped into another
    group as a tab, while Program's group refuses every drop. [auto-blocked: #17]
  - AC-043.21 (removed 2026-12-11, approved by owner) The five templates rule. [none]
  - AC-043.22 (removed 2026-12-11, approved by owner) An empty side keeping its column. [none]
  - AC-043.23 Given any layout, then it is one of four templates, each also with one side only: T1
    left, Program, right and a full-width bottom row; T2 full-height sides with a bottom row under
    the Program; T3 as T2 with each side in two cells; T4 with no bottom row. A stored or saved
    three-equal-columns layout (T5) loads as T4. [none]
  - AC-043.24 Given a drag, then a drop target shows only where the result is a template; panels
    beyond a template's cells join the cell they are dropped on as tabs, and a new side column
    comes from the window edge or the Program's edge. Below 960 px no right column is offered beside
    a left one. [auto-blocked: #17]
  - AC-043.25 Given a side cell empties, then the other takes the full height; when a side or the
    bottom row empties it goes and the Program or the cells above take its space.
    [auto-blocked: #17]
  - AC-043.26 Given the bottom row, then the Layout dialog's Timeline choice, or a drop on the
    Program's or the window's bottom edge, moves it under the Program or to full width. [none]
  - AC-043.27 Given a closed panel reopened or a pop-out docked back, then it returns to its side
    and cell at its last size. [none]
  - AC-043.28 Given the dividers, then they stop at a side column of 240 px, a Program of 480 px
    wide and 230 px high, so its header, status line and transport stay on screen, and a side cell or
    bottom row of 120 px; a cell that holds the Slide strip, alone or as a tab, stops at 140 px, and
    a layout saved with a lower strip or Program opens at that height. [auto-blocked: #17]
  - AC-043.29 Given the main window, then it is at least 800×640; below 960 px the right column's
    panels join the left column as tabs row by row and go back at their old width when it is wide
    again. [none]
  - AC-043.30 Given a drag starts, then every place that takes the drop is outlined with the area the
    panel would fill, the one under the pointer in the accent colour (an area that lies inside another
    is outlined only while it is under the pointer), and a chip with the panel's
    name (and the number of the others, for a group) follows the pointer; elsewhere the pointer shows
    "not allowed" and a drop changes nothing. The outlines go after a drop, Escape, and a drag that
    ends outside the window. [auto-blocked: #17]
  - AC-043.31 Given a drop, then the cells move to their new size in about 150 ms while the Program's
    cell jumps to its size once; with reduced motion nothing moves. [auto-blocked: #17]
- Code: src/renderer/src/dock, src/renderer/src/components/ViewMenu.tsx, src/renderer/src/layout.ts, src/renderer/src/styles/dock.css
- Tests:
  - src/renderer/src/dock/panels.test.ts
  - src/renderer/src/dock/templates.test.ts
  - src/renderer/src/dock/panel-components.test.ts
  - src/renderer/src/dock/resize.test.ts
  - src/renderer/src/layout.test.ts
  - src/renderer/src/components/ui-v2/button-with-tooltip.test.tsx
  - e2e/dock.mjs › "moving a sash marks it modified"
  - e2e/dock.mjs › "an emptied side column goes and the Program takes its width"
  - e2e/dock.mjs › "drag allowed: a second cell under Decks"
  - e2e/dock.mjs › "drag refused: a third cell on the right"
  - e2e/dock-drag.mjs › "panel content left over another cell does not take the drag"
  - e2e/dock-walk.mjs › "a baseline taken mid-resize stays unmodified"
  - e2e/dock-walk.mjs › "a dock laid out after the resize settle stays unmodified"
  - e2e/dock-walk.mjs › "a resize not yet settled reads as unmodified"
- Manual: docs/test-checklist.md › "Dockable layout dan pop-out (Windows)"
- Spec: docs/superpowers/specs/2026-11-28-dockable-layout-design.md
- Changed:
  - 2027-01-01, owner: the code is the source of truth, so AC-043.15 reads 36×36 and "Layout", as shipped; the chip's spoken description reaches the button (#77)
  - 2026-12-30, decided by the UI round coordinator: an allowed place inside another is outlined only
    under the pointer (#240)
  - 2026-12-30, brief of the UI round: a drag lights every allowed place, a chip follows the pointer,
    tabs and cells move smoothly, and a narrow dock refuses a drop for a right column (#240)
  - 2026-12-30, decided by the UI round coordinator: the Program has a minimum height of 230 px, so no
    divider hides Next, Freeze or Black (#240)
  - 2026-12-17, approved by owner: the Slide strip cell has a minimum height of 140 px, and the strip has no footer row (deck name and count are in its tab row, no legend) (#103)
  - 2026-12-03 dockable layout replaces the three columns (plan 2026-11-28-dockable-layout.md)
  - 2026-12-10 the dock only takes the owner's five templates; approved by owner (side columns hold one or two cells each)
  - 2026-12-11 four templates with one-side variants (T5 removed, loads as T4); empty cells, columns and bottom row collapse; bottom row moves by drop; close and pop-out return to the last side and size; minimum sizes; narrow window merges the right column into the left; approved by owner
  - 2026-12-11 main window minimum width 1024 to 800 so the narrow merge is reachable; approved by owner (PR #80)

### F-044 Layout presets and saved layouts
- Status: active
- Area: operator / Layout dialog (View chip)
- Acceptance:
  - AC-044.1 Given the Layout dialog, then its layout select lists the presets Default and Audio
    first, then the saved ones. [auto-blocked: #19]
  - AC-044.2 Given Save current layout as..., then the name is trimmed and must be 1 to 40
    characters; empty reads "Enter a name.", 41 reads "Use 40 characters or fewer.", and a name
    already taken (any case) or a preset name reads "A layout with this name already exists."
    [none]
  - AC-044.3 Given a new layout is saved, then it becomes the source, shown unmodified, and it
    survives a restart. [auto-blocked: #19]
  - AC-044.4 Given a saved layout with changes, then Save changes is enabled, writes the current
    layout and rebaselines (unmodified); for a preset or with no changes it is disabled, as are
    Rename... and Delete.... [auto-blocked: #19]
  - AC-044.5 Given Rename..., then it starts with the current name and refuses another layout's
    name (any case) but accepts its own name in another case. [auto-blocked: #19]
  - AC-044.6 Given Delete..., then it asks "Delete the layout <name>?" first ("This layout cannot
    be used. " before it for a broken one) and deletes on Delete, nothing on Cancel.
    [auto-blocked: #19]
  - AC-044.7 Given unsaved changes and another layout chosen, then a question "Save the changes
    to this layout?" with "This layout has changes that are not saved." offers Save as...,
    Discard and Cancel; Save as goes on to the chosen layout after saving, Discard switches at
    once, Cancel keeps everything. [auto-blocked: #19]
  - AC-044.8 Given the layout, then changing the active tab is not a change, while moving a sash
    or adding, removing or moving a panel is. [auto-blocked: #17]
  - AC-044.9 Given the active saved layout is deleted, then the screen stays as it is and the
    source reads "Default (modified)". [auto-blocked: #19]
  - AC-044.10 Given the source layout can no longer be read at start, then the app shows "Default
    (modified)". [auto-blocked: #19]
  - AC-044.11 Given a layout was used and pop-outs were open, then after a restart the same
    layout is the source with its pop-outs.
    [manual: test-checklist › "Dockable layout dan pop-out (Windows)"]
  - AC-044.12 Given Reset layout in the Layout dialog, then it asks first (the text in AC-043.16),
    and Reset puts back the layout the screen started from and closes the pop-outs.
    [auto-blocked: #19]
  - AC-044.13 Given a stored store from a newer version, then it is read-only: Save as, Save
    changes, Rename and Delete are disabled with the tooltip "Saved layouts were made by a newer
    version." and the stored bytes are not changed. [auto-blocked: #19]
  - AC-044.14 Given a saved layout that cannot be read, then it is listed with " (broken)" and
    choosing it offers only Delete. [auto-blocked: #19]
  - AC-044.15 Given the stored layout list is unreadable, then it is kept once in
    dock-layouts.bak before the first write over it. [auto-blocked: #19]
  - AC-044.16 Given the Layout dialog is open, then it owns the keyboard: its keys never reach Next
    or Black, and Escape closes it; a click outside does nothing. [auto-blocked: #17]
  - AC-044.17 Given the name dialog, then Enter confirms, Escape or Cancel closes it, a click
    outside keeps a typed name, an error shows under the field with role alert and clears when
    typing, and the focus returns to the dialog or chip it came from; closing the Layout dialog
    returns the focus to the View chip. [auto-blocked: #19]
  - AC-044.18 Given the Layout dialog, then it holds the layout select, Save as, Manage (Save
    changes, Rename, Delete), a live preview of the slots, Timeline (Under Program or Full width),
    six panel checkboxes (Program is not listed), Reset layout, Cancel and Done.
    [auto-blocked: #17]
  - AC-044.19 Given the Layout dialog, then changes apply at once, and Cancel or Escape restores the
    layout from when the dialog opened. [auto-blocked: #17]
  - AC-044.20 Given a stored or saved layout that matches no template, then it is repaired to the
    closest one on load with every panel kept; stored entries are never deleted by the repair. [none]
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
- Acceptance:
  - AC-045.1 Given a panel's header, when Pop out is pressed, then the panel moves into its own
    window titled "Bridgecast", at least 240×160, sized by dockview's inner size
    (useContentSize), with the menu bar hidden and background #13141b. [auto-blocked: #16]
  - AC-045.2 Given a pop-out window, then its web preferences are contextIsolation true,
    nodeIntegration false, sandbox false and backgroundThrottling false, with no preload and no
    window.api. [auto-blocked: #16]
  - AC-045.3 Given a window request from the operator window, then only the app's own
    /popout.html is allowed (the app: origin, or the dev server origin in development), with no
    username or password; any other URL is denied, and an http(s) URL opens in the default browser
    instead. [none]
  - AC-045.4 Given a pop-out that would open off screen (monitor gone, bad position), then it is
    clamped into the work area it mostly sits on, shrunk to fit if bigger, or centred on the
    primary display when less than 100×60 px would show; the frame is clamped again once it is
    known. [auto-blocked: #16]
  - AC-045.5 Given the operator window's theme, accent, custom accent properties or reduce
    motion changes, then the pop-out copies them at once and follows later changes.
    [auto-blocked: #16]
  - AC-045.6 Given focus in a pop-out, then Space, arrows, F, B, K, N, D and the clicker still
    drive the Program, and the tab key rules apply there too. [auto-blocked: #16]
  - AC-045.7 Given the main window is minimised, then a pop-out keeps updating and its meters
    keep moving. [auto-blocked: #16]
  - AC-045.8 Given files from Explorer dragged over a popped-out Decks panel, then its deck area
    and Key visual take them as in the main window (changed 2026-12-17, owner request); on any
    other pop-out nothing is highlighted or imported. [manual: test-checklist › "Dockable layout dan pop-out (Windows)"]
  - AC-045.9 Given a dialog or menu is open in the main window, when a key is pressed in a
    pop-out, then the Program does not move; the clicker still steps.
    [manual: test-checklist › "Dockable layout dan pop-out (Windows)"]
  - AC-045.10 Given a popped-out panel, when Dock back is pressed (or its OS window is closed),
    then it returns to its origin group at the same tab position if that group still exists,
    else to its default place, and the other panels keep their sizes; a panel alone closes its
    window. [auto-blocked: #16]
  - AC-045.11 Given a pop-out is open, when the operator window closes, then the pop-out is
    destroyed with it. [none]
  - AC-045.12 Given the pop-out window fails to open, then a note reads "Could not open the
    pop-out window. The panel stays where it is." and the panel stays in the main window.
    [none]
  - AC-045.13 Given a pop-out, then it cannot open further windows, cannot navigate away from
    popout.html, and permission requests from it are denied. [none]
  - AC-045.14 Given a pop-out placed on the HDMI display while HDMI is on, then it sits behind
    Program (never covers it); the panel is brought back with its checkbox in the Layout dialog.
    [manual: test-checklist › "Dockable layout dan pop-out (Windows)"]
  - AC-045.15 Given a pop-out was open, then after a restart it reopens, and a pop-out saved on
    an unplugged monitor appears on a remaining display.
    [manual: test-checklist › "Dockable layout dan pop-out (Windows)"]
  - AC-045.16 Given Pop out is pressed twice quickly, then only one window opens (no blank second
    window). [none]
  - AC-045.17 (Windows) Given a window of the Rust app, the console and a pop-out alike, then its
    page comes with a content security policy: only the app's own scripts run in it. [none]
- Code: src/main/popout-policy.ts, src/renderer/src/dock/popout-window.ts, src/renderer/src/operator-windows.ts, src/renderer/src/dock/ConsoleContext.tsx
- Tests:
  - src/main/popout-policy.test.ts
  - src/renderer/src/operator-windows.test.ts
  - src/renderer/src/dock/window-safety.test.ts
  - tauri/src-tauri/src/popout.rs
  - e2e/popout.mjs › "Program group: header hidden, no tab, no buttons"
  - e2e/slide-folder.mjs › "runs only the app's own scripts"
- Manual: docs/test-checklist.md › "UI library: pop-out, skala dan sentuh (Windows)"
- Spec: docs/superpowers/specs/2026-11-28-dockable-layout-design.md

### F-046 First-run tour
- Status: active
- Area: operator / first run
- Acceptance:
  - AC-046.1 Given first run (no events, tour not done, not suppressed), then the tour opens
    over Home at card 1, "Welcome to Bridgecast". [auto-blocked: #20]
  - AC-046.2 Given the tour, then it is three cards followed by three spotlights: cards "Welcome
    to Bridgecast", "Built for running the show", "Ready when you are" (button "Get started"),
    spotlights "Create your first event" (New event), "Add your first deck" (Add files), "Bring in
    a web page" (Add web page). [auto-blocked: #20]
  - AC-046.3 Given a spotlight, then it has Skip and no Next, it does not advance by itself, and
    it advances only when its control is clicked (the last one when its dialog has been shown and
    closed). [auto-blocked: #20]
  - AC-046.4 Given the spotlights, then they are numbered "1 / 3" to "3 / 3" and cards carry no
    number. [auto-blocked: #20]
  - AC-046.5 Given the last spotlight, then before the Add web page dialog exists the ring sits on
    the Add web page button, and it does not finish while the dialog is open, only after it
    closes. [auto-blocked: #20]
  - AC-046.6 Given Skip, Escape or the end of the tour, then "app-tour" = "done" is stored in
    localStorage and the tour never opens again on that machine. [auto-blocked: #20]
  - AC-046.7 Given an install with at least one event, then the tour never opens: it is marked
    done when the events load. [none]
  - AC-046.8 Given Settings > Updates and version, when "Show the tour again" is pressed, then Settings closes,
    the tour opens again and the Decks panel is reopened for its spotlight. [auto-blocked: #20]
  - AC-046.9 Given the tour is open, then it owns the keys: Space, arrows, F, B, K and N do
    nothing to the Program, Escape ends the tour, and Enter advances a card unless a button has
    focus. [auto-blocked: #20]
  - AC-046.10 Given a card, then Tab stays inside it; given a spotlight, Tab reaches the
    highlighted control. [none]
  - AC-046.11 Given a spotlight target, then the ring follows its rectangle (re-measured every
    250 ms and on resize) and the tip sits below it, above when there is no room, otherwise at
    the bottom right. [none]
  - AC-046.12 Given the tour closes, then focus returns to the control that had it when the tour
    opened. [none]
  - AC-046.13 Given storage is blocked, then the tour still works, cannot be marked done, and
    shows again next launch. [none]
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
- Area: operator / header, Settings > Updates and version
- Acceptance:
  - AC-047.1 Given a packaged Windows build, a Linux AppImage or a Linux .deb install, then it
    checks for updates; a dev build, macOS, a Beta build or BRIDGECAST_NO_UPDATE_CHECK=1 checks
    nothing and shows no update UI. [none]
  - AC-047.2 Given an updatable build, then a check runs 15 s after the operator window first
    shows, then every 6 hours; a failed check is silent (no chip, no error toast) and leaves the
    status idle with checkFailed. [auto-blocked: #21]
  - AC-047.3 Given a check result, then only a newer stable version is announced: a prerelease or
    a version not newer is ignored. [none]
  - AC-047.4 Given a skipped version, then a scheduled check does not announce it; Check for
    updates in Settings clears the skip and brings it back. [auto-blocked: #21]
  - AC-047.5 Given an announced version, then the header chip reads "Update <version>" beside the
    gear (below 1440 px it shows only its icon, with that text as its name), and the banner and Settings > Updates and version show the version and its release notes as plain
    heading, bullet and paragraph lines. [auto-blocked: #21]
  - AC-047.6 Given an announced version and nothing on air, then the download starts by itself;
    given something on air, then it waits and starts when the Program goes off air.
    [auto-blocked: #21]
  - AC-047.7 Given a download in progress, then the banner reads "Downloading Bridgecast
    <version>", shows the percent in a progress bar and has no action button. [auto-blocked: #21]
  - AC-047.8 Given a download failure, then the banner reads "Could not download Bridgecast
    <version>" with "Try again" and the detail "Download failed. Check your connection and try
    again." [none]
  - AC-047.9 Given the update is ready, then "Restart and install" installs it; while anything is
    on air the button is disabled with "Something is on air. Take it off air or wait until the
    show ends." and installUpdate() returns false. [auto-blocked: #21]
  - AC-047.10 Given the update is ready and nothing is on air, when Bridgecast closes, then it
    installs on the way out; with anything on air it never installs.
    [manual: test-checklist › "Auto-update (Windows and Linux AppImage)"]
  - AC-047.11 Given an announced or downloaded version, when Skip this version is pressed, then
    the chip and banner disappear, settings.json holds updates.skippedVersion, it stays hidden
    after a relaunch, and a newer version is still announced. [auto-blocked: #21]
  - AC-047.12 Given a Linux .deb install, then it updates the same way and installs with dpkg
    after asking for the administrator password; a .deb of 0.1.4 or older needs one manual
    install first. [manual: test-checklist › "Auto-update (Windows and Linux AppImage)"]
  - AC-047.13 Given the install button has focus, when Space is pressed, then the next slide is
    taken and no install starts; Enter stays with the button. [auto-blocked: #21]
  - AC-047.14 Given Later, then the banner is hidden for that version but the chip stays. [none]
  - AC-047.15 Given the real update path (GitHub check, download, hash check, NSIS or AppImage
    install), then it is unverified on Windows; only the fake engine is tested.
    [manual: test-checklist › "Auto-update (Windows and Linux AppImage)"]
  - AC-047.16 Given Settings > Updates and version, then the status lines are "Checking for updates…",
    "Bridgecast <v> is available.", "Downloading Bridgecast <v>… <n>%", "Bridgecast <v> is
    downloaded. It installs when you close Bridgecast.", "You're up to date." after a manual
    check, or the error message; the Check for updates button is disabled while checking or
    downloading. [none]
  - AC-047.17 Given GitHub HTML release notes, then they become plain text with headings,
    bullets and paragraphs and decoded entities; text without tags is used as is. [none]
  - AC-047.18 Given two versions, then 1.2.0 is newer than 1.1.9, a prerelease is older than its
    release (1.2.0-beta before 1.2.0), and build metadata is ignored. [none]
  - AC-047.19 Given Windows and Linux are released separately, then the check lists the recent
    releases and updates from the newest stable one that carries this OS's update file
    (latest.yml or latest-linux.yml); a newer release with only the other OS's files is ignored,
    and the release notes come from the chosen release. [none]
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

### F-050 Warning before the console closes on air
- Status: active
- Area: operator / console window
- Acceptance:
  - AC-050.1 (Windows) Given something is on air (a slide or the KV, the rule that holds back an
    update), when the console window is closed (X, Alt+F4, close from the taskbar), then the window
    stays and an alert asks "Close Bridgecast while on air?" with "<event> is still on air. Closing
    stops the output." and the buttons Cancel and Close Bridgecast; Linux does the same.
    [auto: close-on-air › "closing the console on air asks instead of closing"]
  - AC-050.2 (Windows) Given the question is open, then the output does not change and Cancel has
    the focus; Cancel and Escape return to the show; Linux does the same.
    [auto: close-on-air › "the output stays the same while the question is open"]
  - AC-050.3 (Windows) Given the question, when "Close Bridgecast" is pressed, then the app quits
    the normal way and a downloaded update is still not installed.
    [auto: close-on-air › "Close Bridgecast closes the app"]
  - AC-050.4 Given nothing is on air, when the console window is closed, then the app closes at
    once. [auto: close-on-air › "with nothing on air the console closes at once"]
  - AC-050.5 (Windows) Given a minimised console that is closed on air, then it comes back with
    the question. [auto: close-on-air › "a minimised console comes back to ask"]
  - AC-050.6 (Windows) Given the console page does not answer within 2 seconds, when the window is
    closed again, then the app closes; Linux does the same.
    [auto: close-on-air › "the next close goes through a page that does not answer"]
  - AC-050.7 (Windows) Given Windows shuts down or signs out, then nothing asks or blocks it.
    [manual: test-checklist › "Menutup Bridgecast saat on air"]
  - AC-050.8 Given a pop-out dock, the Prepare window or an output window is closed, then nothing
    asks. On macOS nothing asks: closing the console leaves the outputs running. [none]
- Code: src/main/close-guard.ts, src/main/index.ts, tauri/src-tauri/src/close_guard.rs, src/renderer/src/components/CloseOnAirDialog.tsx, src/renderer/src/components/AskDialog.tsx
- Tests:
  - src/main/close-guard.test.ts
  - e2e/close-on-air.mjs › "a second close asks again"
- Manual: docs/test-checklist.md › "Menutup Bridgecast saat on air"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
- Changed:
  - 2026-12-28 (owner) closing the console while something is on air asks first
