<!-- acceptance: required -->

# Events

### F-035 Events, tabs and the on-air event
- Status: active
- Area: operator / header
- Acceptance:
  - AC-035.1 Given the console header, then the open events are one tab list named "Open events", one tab per event opened this run, in opening order. [auto: smoke › "open events are a tab list in the header"]
  - AC-035.2 Given 8 tabs are open, when a ninth event opens, then 8 tabs stay and the oldest tab that is neither the new event nor the output's air event is dropped. [none]
  - AC-035.3 Given an event on air, then its tab carries `data-live` and the on-air mark. [auto: smoke › "the on-air event has a live tab"]
  - AC-035.4 Given the live tab, then in the place of the × it shows one mark: a filled orange dot
    when live, else the frozen, black or key visual icon in its colour. Its tooltip reads "<name>,
    on air. Take it off air first." (", frozen", ", black" or ", key visual" after "on air") and
    the tab keeps its width on and off air; any other tab's tooltip is its full name.
    [auto: smoke › "the on-air tab has its mark and no ×"]
    [auto: smoke › "a tab keeps its width on and off air"]
  - AC-035.5 Given the live tab, then it has no × button. [auto: smoke › "the live tab has no × button"]
  - AC-035.6 Given the live tab focused, when Delete is pressed, then the tab stays and the output keeps its slide. [auto: smoke › "Delete on the live tab leaves the tab and the output alone"]
  - AC-035.7 Given the live tab, when it is middle-clicked, then the tab stays and the output keeps its slide. [auto: smoke › "a middle click on the live tab leaves the tab and the output alone"]
  - AC-035.8 Given the on-air event has no tab, then its tab is opened again (over the cap, the oldest other tab goes); off air or already open, the tab list is unchanged. [none]
  - AC-035.9 Given an event is on air, when Home is opened and Delete is pressed on its tab, then the output is unchanged: the same slide is shown, with the same canvas and take. [auto: web › "Home and Delete on the air event tab leave shown, canvas and take unchanged"]
  - AC-035.10 Given another event's tab is opened while a slide is live, then the tally stays LIVE. [auto: smoke › "output stays LIVE after switching event"]
  - AC-035.11 Given a web page is live, when another event is opened, then the same page stays on air. [auto: web › "switching event keeps the live web page on air"]
  - AC-035.12 Given another event's slide is taken, then that event's slide goes on air. [auto: web › "a slide of the new event goes on air"]
  - AC-035.13 Given the app starts, then it opens on Home, not the console. [auto: smoke › "a first run opens on Home, not the console"]
  - AC-035.14 Given the app starts, then no event tab is open, and no tab comes back from the last run. [auto-blocked: #22]
  - AC-035.15 Given Home is open, then the Home button is pressed, and clicking it keeps Home open: it only ever opens Home. [auto-blocked: #22]
  - AC-035.16 Given a tab is clicked, then the console shows that event at its saved position. [auto: smoke › "switching back restores the position"]
  - AC-035.17 Given Home is open with an event on air, when "Back to console" is pressed, then the on-air event's console opens; with nothing on air it returns to the current tab's console when that tab is open. [manual: test-checklist › "Home dan tab event (Windows)"]
  - AC-035.18 Given a tab is hovered, then a tooltip shows its full name. [auto: smoke › "an event tab shows its full name in a tooltip"]
  - AC-035.19 Given the tabs do not fit the list (one pixel of slack) after the header's buttons
    have made room (AC-035.21), then an "All open events" button appears and its menu lists every
    open tab; when they fit again the button and the menu go. [auto-blocked: #15]
  - AC-035.20 Given the tab list, when the wheel turns vertically over it, then it scrolls sideways. [none]
  - AC-035.21 Given several event tabs, then a name shows in full up to 160 px, then an ellipsis.
    When the tabs do not fit, HDMI, OMT, NDI and Sound lose their word (a warning or an error
    keeps it), then the canvas button its number, then the row scrolls with the on-air tab in view
    at the edge and no tab wider than half of the list. Each comes back as soon as there is room.
    [auto: smoke › "HDMI gives up its word to the tabs, an OMT error keeps its word"]
    [auto: smoke › "HDMI takes its word back when the tabs fit again"]
    [manual: test-checklist › "Home dan tab event (Windows)"]
  - AC-035.22 Given a tab focused, then ArrowLeft and ArrowRight move focus around the tabs, Home and End go to the first and last, and Space selects the focused tab. [none]
  - AC-035.23 Given a tab focused, when the arrows or Space are pressed, then the Program slide does not move. [auto: smoke › "arrows and Space on an event tab keep the slide"]
  - AC-035.24 Given a KV, a native slide show or a web page is on air, when another tab is opened or Home is shown, then HDMI and the network receivers keep the same picture. [manual: test-checklist › "Home dan tab event (Windows)"]
  - AC-035.25 Given the header, then there is no Event menu. [none]
  - AC-035.26 Given a tab that is not the air event, when it is middle-clicked, then the tab closes. [auto: smoke › "a middle click on the tab after Off air closes it"]
  - AC-035.27 Given a tab that is not the air event, when Delete is pressed on it, then the tab closes. [none]
  - AC-035.28 Given Settings > Header buttons, then one switch per button shows or hides Clicker,
    HDMI, OMT, NDI, Sound and Canvas in the console header; all are on by default and the choice is
    saved in settings.json. [auto-blocked: #18]
  - AC-035.29 Given the HDMI, OMT or NDI chip, then its state is the dot only; a word appears for a
    warning or an error. [none]
  - AC-035.30 Given several event tabs, then a tab has no surface: semibold small text, 12 px
    between tabs and a 2 px line that lies on the header's bottom line. Not selected is quaternary
    text, hovered is secondary text with no line, selected is brand text with the orange line;
    dark and light. [manual: test-checklist › "Home dan tab event (Windows)"]
  - AC-035.31 Given a window below 1024 px, then on the console and on Home a native select "Open
    events" stands where the tabs were: every open event (the on-air one with ", on air") and,
    under a separator, "Close <name>" for the shown event unless it is on air. Beside it is the
    event on air: its name and mark, which shows it when pressed, or only the mark when it is the
    shown one. Arrows open the list, and no key pressed in the select reaches the console. The
    header shows the brand mark without the word "Bridgecast", the select is at least 90 px wide,
    and when room is short the on-air name is cut, down to the mark alone.
    [auto: smoke › "at 800 px a select replaces the tabs"]
    [auto: smoke › "at 800 px the word Bridgecast is hidden, the select keeps 90 px and nothing covers New"]
    [auto: smoke › "keys in the event select leave the Program and the event alone"]
  - AC-035.32 Given an event tab reached with Tab, then one line goes round the whole tab, its name
    and end mark together: 1.5 px, radius 8, 36 px high, as wide as the underline.
    [auto: focus › "every kind of control shows the focus line on its own edge"]
- Code: src/renderer/src/components/EventTabs.tsx, src/renderer/src/components/EventSelect.tsx, src/renderer/src/components/AirMark.tsx, src/renderer/src/components/header-room.ts, src/renderer/src/open-tabs.ts, src/renderer/src/components/tab-overflow.ts, src/renderer/src/components/Header.tsx, src/renderer/src/App.tsx
- Tests:
  - e2e/focus.mjs
  - src/renderer/src/open-tabs.test.ts
  - src/renderer/src/components/tab-overflow.test.ts
  - src/renderer/src/components/header-room.test.ts
  - e2e/smoke.mjs › "keys in the event select leave the Program and the event alone"
  - e2e/smoke.mjs › "the live tab has no × button"
  - e2e/smoke.mjs › "Delete on the live tab leaves the tab and the output alone"
  - e2e/smoke.mjs › "output stays LIVE after switching event"
  - e2e/web.mjs › "Home and Delete on the air event tab leave shown, canvas and take unchanged"
- Manual: docs/test-checklist.md › "Home dan tab event (Windows)"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
- Changed:
  - 2026-11-06 Off air and the live tab (plan 2026-11-06-off-air-and-live-tab.md)
  - 2026-11-17 the app always starts on Home; the Home button only opens Home
  - 2026-12-11 header buttons can be hidden, On/Off words removed from the chips; approved by owner
  - 2026-12-28 (owner) tabs that are not selected have a surface of their own instead of looking switched off
  - 2026-12-31 (owner) underline tabs, one on-air mark in the place of the ×, the header's buttons make room for the names, a select below 1024 px (replaces the 2026-12-28 surfaces)
  - 2027-01-01 (owner) the keyboard focus line of a tab goes round the whole tab, thin, and the tabs sit 4 px apart
  - 2027-01-01 (owner) the "Header buttons" menu of the header moved into Settings

### F-036 Home
- Status: active
- Area: operator / Home
- Acceptance:
  - AC-036.1 Given a first run, then Home opens with the Welcome hero: "Welcome to" and the Bridgecast mark and word. [auto: smoke › "Home opens with the Welcome hero and the Bridgecast logo"]
  - AC-036.2 Given a first run, then the Getting started checklist shows on Home. [auto: smoke › "Home shows the Getting started checklist"]
  - AC-036.3 Given a first run, then the first checklist step "Create an event" is not done. [auto: smoke › "the first checklist step (Create an event) is not done yet"]
  - AC-036.4 Given the checklist, then its steps are Create an event (an event exists), Add your files (some event has a deck), Connect the HDMI display (HDMI is on), Take a slide on air (a slide is on Program, not a KV or Black); a done step shows a checked icon and "Done: ", an undone one an empty circle and "To do: ", only the first undone step shows its hint, and the header counts "N of M done". [none]
  - AC-036.5 Given no events, then the full checklist always shows, hidden or not; with events it is compact until hidden or every step is done; Hide writes "hidden" under "home-guide", and "Show the guide again" brings it back while a step remains. [none]
  - AC-036.6 Given Recent, then it lists non-archived events, the on-air event first, then newest last opened, ties by created time then file order, at most 12; the on-air event is also first in All and Archive. [none]
  - AC-036.7 Given All, then archived events are included; given Archive, only archived ones show. [none]
  - AC-036.8 Given the search field, then a trimmed, case-insensitive match on an event name or a deck name filters the list; its label is "Search events and decks". [none]
  - AC-036.9 (removed 2026-12-11, approved by owner) The Home filter menu. [none]
  - AC-036.10 Given the layout toggle, then Grid or List is chosen, and the tab and layout are restored on the next start. [none]
  - AC-036.11 Given an event card, then its line is "No decks yet", "1 deck" or "N decks", followed by " · Archived", " · Opened this minute", " · Opened today, HH:MM", " · Opened yesterday, HH:MM", " · Opened d Mmm" or " · Created d Mmm". [none]
  - AC-036.12 Given the card menu, then Archive, or Unarchive for an archived event, changes the flag and keeps the tab and the output; Archive is disabled for the on-air event with the note "On air. Take a slide of another event first.", and main refuses it with "This event is on air. Take a slide of another event, then archive it." while that event has something on the output. [none]
  - AC-036.13 Given an empty list, then the message is "No events yet. Create one to add decks.", "No events match “<query>”.", "No archived events." or "No events here."; Clear search shows only when events exist and a query is set. [none]
  - AC-036.14 Given something is on air, then Home shows the on-air banner. [auto: smoke › "Home shows the on-air banner"]
  - AC-036.15 Given the on-air banner, then it shows the tally word, what the audience sees (deck and slide, Key visual or deck name, else the event name) and the event name. [none]
  - AC-036.16 Given the on-air banner, then Back to console is the primary button. [none]
  - AC-036.17 Given Off air on the banner, then an alert asks "Take <event> off air?" and says "The output goes to STANDBY." [auto: smoke › "the confirm names the event and says the output goes to STANDBY"]
  - AC-036.18 Given the Off air question, then it is an alert dialog. [auto: smoke › "the Off air question is a modal alert dialog"]
  - AC-036.19 Given the Off air question, when Escape is pressed, then it closes, Home keys stayed out, and focus is back on Off air. [auto: smoke › "Off air alert: Escape cancels, Home keys stayed out, focus is back on the button"]
  - AC-036.20 Given the Off air question, when the scrim is clicked, then it stays open. [auto: smoke › "a click outside the Off air alert does not close it"]
  - AC-036.21 Given Take off air is confirmed, then the output returns to STANDBY (not Black), the banner goes and no tab is live. [auto: smoke › "Off air returns the output to STANDBY, not Black, and no tab is live"]
  - AC-036.22 Given Cancel on the Off air question, then the output stays live and the banner stays. [auto: smoke › "Cancel closes the confirm and leaves the output live"]
  - AC-036.23 Given Home, then every console shortcut is paused (App ignores keys while Home is the view); Home's own keys work: Escape goes back to the console, / focuses the search (Escape clears it, then blurs it), N opens New event; a dialog or menu keeps the keys first. [none]
  - AC-036.24 Given Home, then New event is always a primary button, also next to Open console or
    Back to console. [none]
  - AC-036.25 Given text in the search field, then a clear button empties it. [none]
  - AC-036.26 Given Settings > Shortcuts and clicker > Single-key shortcuts is off (it is on by default), then N
    and / do nothing on Home. [none]
  - AC-036.27 Given Delete in a card menu, then it asks first, naming the event, then removes the event,
    its decks (slides and originals) and its KV from this PC. [none]
  - AC-036.28 Given the on-air event, then Delete is disabled. [none]
  - AC-036.29 Given Home, then the header shows only brand, Home, New and Settings. [none]
- Code: src/renderer/src/components/Home.tsx, src/renderer/src/home.ts, src/renderer/src/components/GettingStarted.tsx, src/renderer/src/components/BrandMark.tsx
- Tests:
  - src/renderer/src/home.test.ts
  - e2e/smoke.mjs › "a first run opens on Home, not the console"
  - e2e/smoke.mjs › "Home shows the Getting started checklist"
  - e2e/smoke.mjs › "Home shows the on-air banner"
- Manual: docs/test-checklist.md › "Home dan tab event (Windows)"
- Changed:
  - 2026-12-11 filter bar row, Filters menu, Single-key shortcuts switch; approved by owner (Home review findings 1-11)
  - 2026-12-11 Filters menu removed, New event always primary (overrides review finding 6), reusable search bar; approved by owner
  - 2026-12-11 Delete event in the card menu; Home header without output chips; button-border tabs restored; approved by owner
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

### F-037 New event and per-event outputs
- Status: active
- Area: operator / New event dialog
- Acceptance:
  - AC-037.1 Given the Name field, then leading and trailing spaces are trimmed; empty or blank is refused with "Type a name for the event.", more than 60 characters with "Use 60 characters or fewer.", and a name equal to an existing one ignoring case with "An event with this name already exists. Pick another name."; the field accepts at most 60 characters. [none]
  - AC-037.2 Given the Canvas list, then it reads Default (<machine canvas>), Full HD 1920×1080, 2K QHD 2560×1440, 4K UHD 3840×2160, HD 1280×720, Match HDMI display (<display size>), or "Match HDMI display (not connected)" (disabled) without a usable display, and Custom size, in that order. [none]
  - AC-037.3 Given Custom size, then each side is rounded down to an even number, then checked: 320 to 7680 px per side and at most 3840×2160 in total, else the field shows "Use a width and height from 320 to 7680 pixels, at most 3840×2160 in total." and no event is created. [none]
  - AC-037.4 Given Custom size with an empty width, when Create event is pressed, then the dialog stays open and shows the canvas error. [auto-blocked: #22]
  - AC-037.5 Given the Outputs switches, then HDMI, OMT and NDI show what is on now on this PC. [auto-blocked: #22]
  - AC-037.6 Given no Outputs switch is changed, then the event saves exactly what is on now; given switches are changed, it saves the chosen values. [none]
  - AC-037.7 Given the dialog is untouched, when the scrim is clicked, then it closes; given a typed name, chosen files, a changed Canvas or a changed Outputs switch, then it stays open. [auto-blocked: #22]
  - AC-037.8 Given the Canvas list is open, when Escape is pressed, then only the list closes, not the dialog. [auto-blocked: #22]
  - AC-037.9 Given the dialog, then focus starts in Name, Tab stays inside it, and Escape or Cancel closes it (unless an event is being created). [none]
  - AC-037.10 Given Decks (optional), then picked or dropped files and folders are read (a folder with its subfolders), and only PPTX, PPT, PDF, image (PNG, JPG, WebP, GIF, BMP, AVIF), MP4, M4V, WebM, MOV and MKV are kept; other files are counted and reported as "1 item was left out: only ..." or "N items were left out: only ...". [none]
  - AC-037.11 Given a folder is chosen, then its decks are listed in natural name order. [auto-blocked: #22]
  - AC-037.12 Given the file list, then a file with the same name and size is listed once, each row has a Remove button, and removing one leaves the rest. [auto-blocked: #22]
  - AC-037.13 Given files listed in the dialog, when the event is created, then they are imported into it as decks in that order. [auto-blocked: #22]
  - AC-037.14 Given the dialog, when Escape is pressed, then no event is created and the current tab and position stay. [auto: smoke › "Escape cancels the new event (no event created, selection kept)"]
  - AC-037.15 Given an event created with the 4K canvas chosen, then 3840×2160 is saved on the event. [auto-blocked: #22]
  - AC-037.16 Given Default is chosen, then no canvas is saved and the event follows the machine default. [none]
  - AC-037.17 Given the event with its canvas is on air, then the output uses it as its override, and viewing another event keeps the air event's canvas. [auto: smoke › "viewing another event keeps the on-air event canvas (3840x1080)"]
  - AC-037.18 Given the air event's canvas override, when "Use default" is chosen, then the output returns to the machine canvas. [auto: smoke › "event canvas removed (Use default): the output is 1920x1080 again"]
  - AC-037.19 Given the event's saved Outputs, then they are applied when it becomes the air event: at once when nothing else owns the output, otherwise at its first take; opening another event leaves the outputs alone. [auto-blocked: #22]
  - AC-037.20 Given a switch flipped in the Output panel while the event owns the output, then that event remembers it; an event with no saved outputs is left alone. [auto-blocked: #22]
  - AC-037.21 Given HDMI cannot turn on (no usable display), then HDMI stays off and the event keeps its wish for the next time. [none]
  - AC-037.22 Given saved outputs on disk, then only three booleans are kept and an incomplete or non-boolean value is dropped. [none]
  - AC-037.23 Given an event created from Home, then the console opens with that event's tab. [auto: smoke › "creating an event from Home shows the console"]
  - AC-037.24 Given the same, then the event is open in the console's tab bar. [auto: smoke › "the event created on Home is open in the console"]
  - AC-037.25 Given the dialog with a valid name, when Enter is pressed in the form, then the event is created. [none]
  - AC-037.27 Given the dialog at 720 px wide or more, then Name is on top, Decks is the larger
    column at the left, Canvas and then Outputs are at the right, and Cancel and Create event stay
    in view while the columns scroll; below 720 px it is one column in that order; Tab follows the
    order on screen. [manual: test-checklist › "Library dan event"]
  - AC-037.28 Given no file is listed, then the drop area fills the Decks column; given files, the
    list takes its place and scrolls inside the column, with "Add files" and "Add folder" above it.
    [none]
  - AC-037.29 Given a listed file, then its row has a 16:9 thumbnail, the name (cut with an
    ellipsis, full name in a tooltip), its type and size, and Remove; an image shows its own
    picture, PPTX, PPT, PDF and video show their type icon and are not read for it.
    [auto-blocked: #22]
  - AC-037.30 Given a chosen Canvas size, then an outlined frame of that ratio, at most 72 px
    high, says the size under the list; an invalid custom size shows none. [auto-blocked: #22]
  - AC-037.31 Given the Outputs group, then HDMI, OMT and NDI are rows of one bordered group, and
    the help icon beside "Outputs" says "Switched when this event takes the output. The Output
    panel can still change them."; "No second display is connected: HDMI stays off until one is."
    shows only when HDMI is on with no second display. [none]
  - AC-037.26 Given the dialog is opened, then the Canvas list starts on Full HD 1920×1080, even when the machine default is another size, and an untouched dialog saves 1920×1080 on the event; Default (<machine canvas>) stays in the list. [auto-blocked: #22]
- Code: src/renderer/src/components/NewEventDialog.tsx, src/renderer/src/new-event.ts, src/shared/event-outputs.ts
- Tests:
  - src/renderer/src/new-event.test.ts
  - src/shared/event-outputs.test.ts
  - e2e/smoke.mjs › "Escape cancels the new event (no event created, selection kept)"
  - e2e/new-event.mjs › "saves Full HD without a change to the Canvas list"
- Manual: docs/test-checklist.md › "Library dan event"
- Spec: docs/superpowers/specs/2026-10-27-canvas-audio-levels-design.md
- Changed:
  - 2026-11-17 Canvas list and Outputs switches added (asked for by the user); HDMI switching by an event is not verified with a real second display
  - 2026-12-15 (owner): the Canvas list starts on Full HD 1920×1080, not on Default (machine canvas); existing events keep their size (issue #98)
  - 2026-12-16 (owner): 2K QHD 2560×1440 added to the Canvas list between Full HD and 4K UHD (issue #98)
  - 2026-12-28 (owner): the dialog is wider, in two columns, with a preview of the files and the Canvas; the Canvas hint is gone and the Outputs hint moved to a help tooltip
