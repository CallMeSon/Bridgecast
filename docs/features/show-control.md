<!-- acceptance: required -->

# Show controls

### F-001 Transport bar
- Status: active
- Area: operator / Program column
- Acceptance:
  - AC-001.1 Given a 3-slide deck on slide 1, the transport position reads "01 / 03": both numbers
    padded to the width of the total, at least two digits. [auto: smoke › "position on slide 1 after import"]
  - AC-001.2 Given the console, the transport row under the monitor shows Prev, the position, Next,
    Freeze (icon only: accessible name "Freeze", tooltip "Freeze (F)"), KV and Black. The status
    row and the transport row sit at the bottom of the Program panel; the monitor is centred in
    the spare height above them. [auto: smoke › "transport bar shows Prev, position, Next, Freeze, KV and Black"]
  - AC-001.3 Given an event without a KV, the KV button stays in the row and is disabled. [auto: smoke › "no KV: the KV button is disabled"]
  - AC-001.4 Given the last slide is live and auto advance is off, the Next button stays in the row
    and is disabled. [auto: smoke › "off: end of deck says Next stops, Next disabled"]
  - AC-001.5 Given the window is 1280×720, the transport row ends above the slide strip and never
    overlaps it. [auto: smoke › "transport and controls fit above the strip at 1280×720"]
  - AC-001.6 Given the Program column is dragged to its narrowest, every transport control stays
    inside it with no sideways scroll. [auto: smoke › "all controls visible, no sideways scroll"]
  - AC-001.7 Given Black was turned on from the button or with B, a toast "Black on air. The
    audience sees black." with an Undo button stays for 4 s (`TOAST_MS`); Undo turns Black off, and
    the toast goes as soon as Black turns off. [none]
  - AC-001.8 Given a web deck is current, the transport hides the slide position (a page has no
    slide count). [none]
  - AC-001.9 Given the settings are still loading, Monitor and Mute are disabled; once loaded each
    shows its flag with `aria-pressed`. [none]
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
  - 2026-12-11 the transport sound controls are disabled, with a note, for PowerPoint decks (F-018)
  - 2026-12-11 for PowerPoint decks the transport sound controls give way to one note (F-018, owner request)
  - 2026-12-17 Freeze is an icon-only button (#103, owner approved)
  - 2026-12-17 in Preview, Prev and Next move the preview and Put live follows Next (F-049)
  - 2026-12-11 sound that does not fit on the row collapses into the Sound popover; no space is left under the row (#89, owner request)


### F-002 Tally and Program state
- Status: active
- Area: operator / Program
- Acceptance:
  - AC-002.1 Given the app just started and nothing was taken, the tally reads STANDBY. [auto: smoke › "empty app shows STANDBY"]
  - AC-002.2 Given a slide was taken and is not frozen, black or KV, the tally reads LIVE. [auto: smoke › "Space puts the next slide LIVE"]
  - AC-002.3 Given Freeze holds a slide on air, the tally reads FROZEN. [auto: smoke › "F shows FROZEN"]
  - AC-002.4 Given a slide is on air and Black is on, the tally reads BLACK. [auto: smoke › "B shows BLACK"]
  - AC-002.5 Given a KV is forced on air over a slide, the tally reads KV. [none]
  - AC-002.6 Given STANDBY with an automatic KV (nothing taken), the tally stays STANDBY while
    the KV shows. [auto: smoke › "automatic KV keeps the STANDBY tally"]
  - AC-002.7 Given a slide is frozen and the operator moves the position, the monitor shows the held
    slide, not the position. [auto: smoke › "F then Space keeps the old frame"]
  - AC-002.8 Given Fade, taking the next slide shows intermediate frames between the two slides. [auto: smoke › "Fade shows intermediate frames"]
  - AC-002.9 Given a click on the Fade radio, the next arrow key takes the next slide and the
    transition stays Fade. [auto: smoke › "ArrowRight after a click on Fade takes the next slide and the transition stays Fade"]
  - AC-002.10 Given each tally, the audience note says what the audience sees: "Audience sees
    slide n", "Audience sees the web page", "Audience sees black", "Audience sees the key visual"
    or "Audience sees the standby card"; until a taken still picture is on the monitor and every output it names the
    slide still there, adding "; slide n is loading" after 500 ms; while frozen it says ", held" after the slide or web
    page. [none]
  - AC-002.11 Given the operator window in Live, Next and Prev act on Program directly; Preview
    (F-049) only browses until Put live. The panel is Info (its content is titled Frozen while
    frozen), and the words are event, deck, slide, Program (PGM), Preview, Next, Prev, Freeze,
    Black, KV, Cut, Fade. [none]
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
- Acceptance:
  - AC-003.1 Given a slide is live, pressing Space takes the next slide live. [auto: smoke › "Space puts the next slide LIVE"]
  - AC-003.2 Given the position advanced, pressing ArrowLeft goes back one slide. [auto: smoke › "ArrowLeft goes back"]
  - AC-003.3 Given the operator holds Space (repeated keydowns), exactly one slide advances. [auto: smoke › "a held Space advances exactly one slide"]
  - AC-003.4 Given synthetic ArrowRight keydowns with `repeat: true`, they are ignored. [auto: smoke › "synthetic repeated ArrowRight is ignored"]
  - AC-003.5 Given a clicker that sends Down/Up arrows instead of PageDown/PageUp, Down is Next
    and Up is Prev. [none]
  - AC-003.6 Given focus is on a deck row, Alt+Arrow reorders the deck and never acts as Prev or
    Next. [auto: smoke › "Alt+arrows on a deck never act as Prev/Next"]
  - AC-003.7 Given focus is on a slide thumbnail, Alt+Arrow reorders the slide and never acts as
    Prev or Next. [auto: smoke › "Alt+arrows on a thumbnail never act as Prev/Next"]
  - AC-003.8 Given a live web page, two Next presses send the page two ArrowRight keys (one per
    press) and never move the deck position; while Interact is on, no arrow key is sent to the
    page. [auto: web › "two presses = counter 2 (one key per press)"]
  - AC-003.9 Given a Bridgecast pop-out window has focus, show keys still drive the Program. [manual: test-checklist › "Dockable layout dan pop-out (Windows)"]
  - AC-003.10 Given focus is inside the output popover, every show key is ignored there (the
    popover owns its keys). [none]
  - AC-003.11 Given Ctrl, Alt or Meta is held, no Next or Prev action fires. [none]
  - AC-003.12 Given Preview is on (F-049), Space and the arrows move the preview; PageDown and
    PageUp still move the show. [auto: preview › "PageDown does not move the preview"]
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
- Acceptance:
  - AC-004.1 Given a slide is on air, pressing F sets the tally to FROZEN. [auto: smoke › "F shows FROZEN"]
  - AC-004.2 Given FROZEN, moving the position does not change the output frame. [auto: smoke › "F then Space keeps the old frame"]
  - AC-004.3 Given FROZEN, the Next panel is titled Frozen and shows the operator position slide and position. [auto: smoke › "frozen: Next panel titled Frozen"]
  - AC-004.4 Given FROZEN and the position moved, pressing F again keeps the held slide live and returns the position to it. [auto: smoke › "unfreeze keeps slide 2 on the output; the position returns to 2 / 3"]
  - AC-004.5 Given FROZEN, after unfreezing the Next panel is titled Info again. [auto: smoke › "unfrozen: Next panel title is back"]
  - AC-004.6 Given STANDBY (no slide on the output), the Freeze button is disabled and F does nothing. [none]
  - AC-004.7 Given FROZEN, unfreezing is possible even when the held deck is gone (only the freeze clears). [none]
  - AC-004.8 Given FROZEN on another deck, unfreezing returns the position to the live deck. [none]
  - AC-004.9 Given FROZEN and BLACK, unfreezing keeps Black and the same slide behind it. [none]
  - AC-004.10 Given FROZEN on a web page that is not Ready and not hidden by Black or KV, pressing F is refused: the output stays frozen on the last good frame and the Freeze button says "Web page not ready"; once the page is Ready, F unfreezes as before. [manual: test-checklist › "Deck web (browser source)"]
- Code: src/shared/program.ts, src/main/state.ts, src/renderer/src/model.ts, src/renderer/src/components/TransportBar.tsx, src/renderer/src/components/UpNext.tsx
- Tests:
  - src/shared/program.test.ts
  - src/main/state.test.ts
  - src/renderer/src/model.test.ts
  - e2e/smoke.mjs › "F shows FROZEN"
  - e2e/smoke.mjs › "unfreeze keeps slide 2 on the output; the position returns to 2 / 3"
  - e2e/smoke.mjs › "frozen: Next panel titled Frozen"
- Manual: docs/test-checklist.md › "Jendela operator yang didesain ulang (Windows)"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
- Changed:
  - 2026-10-08 unfreeze keeps the held slide live (before, unfreeze took the preview live)
  - 2026-12-09 unfreeze is refused while the frozen web page is not Ready (issue #45; before, a page reloaded while frozen went live loading or blank)
  - 2026-12-17 icon-only Freeze button; the frozen look-ahead is titled Frozen instead of Preview (#103, owner approved)

### F-005 Black
- Status: active
- Area: operator / Program
- Acceptance:
  - AC-005.1 Given a slide is LIVE, pressing B makes the output fully black. [auto: smoke › "B makes the output fully black"]
  - AC-005.2 Given BLACK on a video slide, pressing B again shows the last frame at once (no replay, within 300 ms). [auto: smoke › "Black then Black off shows the last frame at once"]
  - AC-005.3 Given BLACK while FROZEN, pressing B then F returns the same slide and the tally to LIVE. [auto: smoke › "B and F again return to LIVE"]
  - AC-005.4 Given a KV on air, pressing B turns the KV off and the tally reads BLACK. [auto: smoke › "B turns KV off"]
  - AC-005.5 Given BLACK with a KV, pressing K turns Black off and shows the KV. [auto: smoke › "K turns Black off"]
  - AC-005.6 Given Black was turned on from the transport button, its `aria-pressed` is true, and false once Black is off. [none]
  - AC-005.7 Given the "." key (the blank-screen button of many clickers), it toggles Black like B. [none]
  - AC-005.8 Given a network output, Black makes its frames black too. [auto: network › "Black makes the frames black"]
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
- Acceptance:
  - AC-006.1 Given an event without a KV, K does nothing and the KV button is disabled. [none]
  - AC-006.2 Given a KV uploaded at STANDBY, the output shows it by itself and the tally stays STANDBY. [auto: smoke › "automatic KV keeps the STANDBY tally"]
  - AC-006.3 Given a slide LIVE and a KV, pressing K puts the KV on the output and the KV button reads pressed. [auto: smoke › "K: KV button pressed"]
  - AC-006.4 Given KV on air over a slide, pressing K again returns to the slide (no black). [auto: smoke › "K, B, K, K: KV and Black take turns and the slide comes back"]
  - AC-006.5 Given KV on air, pressing B turns the KV off (Black). [auto: smoke › "B turns KV off"]
  - AC-006.6 Given STANDBY with a KV, pressing K leaves the KV (the output goes black) and the KV button reads not pressed. [auto: smoke › "K at STANDBY: KV button not pressed"]
  - AC-006.7 Given a KV on air while LIVE, Remove is enabled; removing it brings the slide back and disables the button. [auto: smoke › "KV removed on air: KV button disabled, slide back on the output"]
  - AC-006.8 Given the KV is forced on air, switching event keeps the same KV image on the output. [auto: smoke › "the KV image on air is unchanged by the event switch"]
  - AC-006.9 Given a network output, the frames show the KV colour. [auto: network › "KV changes the frame content (key visual colour)"]
  - AC-006.10 Given a non-image file chosen as KV, it is refused with the inline error "This KV
    format is not supported. Choose a PNG, JPG, or WebP image.". [auto: smoke › "a non-image KV is refused with an inline error"]
  - AC-006.11 Given a deck set to Stretch, the KV on air still draws Fit. [auto: smoke › "KV on: the top layer is data-fit"]
  - AC-006.12 Given a short Decks panel, the Key visual is one row and the deck list keeps at least one full row or card. [none]
  - AC-006.13 Given a Decks panel at least 640 px wide and 200 px high, the Key visual is a column beside the deck list; in a narrower panel it sits below the list and its picture is at most 320 px wide. [none]
  - AC-006.14 Given a KV, the line under its picture is the name of the file the operator chose; a KV chosen before Bridgecast kept that name reads "Key visual". [auto: smoke › "the KV tile names the chosen file"]
- Changed: 2026-12-17, approved by owner (issue #83, panel sizes brief): the Key visual has a wide and a tall variant instead of stretching with the panel.
- Code: src/shared/program.ts, src/renderer/src/components/Library.tsx, src/renderer/src/components/kv-layout.ts, src/renderer/src/components/TransportBar.tsx, src/main/library.ts
- Tests:
  - src/shared/program.test.ts
  - src/renderer/src/components/kv-layout.test.ts
  - src/main/library.test.ts
  - tauri/src-tauri/src/library.rs
  - e2e/smoke.mjs › "the KV tile names the chosen file"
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
- Acceptance:
  - AC-007.1 Given a deck on air, pressing D takes the next deck at slide 1. [auto: web › "D takes the next deck (a ready web deck)"]
  - AC-007.2 Given a deck not first, pressing Shift+D takes the previous deck. [auto: web › "Shift+D takes the previous deck"]
  - AC-007.3 Given Caps Lock or either letter case, Shift decides: D without Shift is next, Shift+D is previous. [none]
  - AC-007.4 Given a live web page, D, Shift+D, N, Shift+N, B and K are not sent to the page (Next and Prev are). [none]
  - AC-007.5 Given the first deck, Shift+D changes nothing; given the last deck, D changes nothing. [none]
  - AC-007.6 Given a pending take (nothing of these decks on air), D takes the pending deck first instead of skipping it. [none]
  - AC-007.7 Given FROZEN, D moves only the preview (shown and take unchanged). [none]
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
- Acceptance:
  - AC-008.1 Given an event, Add section (also in the deck menu) creates a section row at the end of the list. [auto: smoke › "sections: a new section lands at the end of the list"]
  - AC-008.2 Given a new section in rename mode, typing a name and pressing Enter saves it ("Section Talk 2"). [auto: smoke › "sections: the new section is named Talk 2"]
  - AC-008.3 Given a section row, dragging it before a deck places it there. [auto: smoke › "sections: dragging the section row puts it before the third deck"]
  - AC-008.4 Given a section row, dropping a deck on it moves the deck below the section. [auto: smoke › "sections: dragging a deck onto the section row moves it below the section"]
  - AC-008.5 Given a deck below a section, Alt+ArrowUp moves it back above the section. [auto: smoke › "sections: Alt+ArrowUp moves the deck back above the section"]
  - AC-008.6 Given auto advance on and the last slide of a section live, Space does not cross into the next section (frame and tally unchanged). [auto: smoke › "sections: Space on the last slide of a section does not cross into the next one"]
  - AC-008.7 Given that boundary, Info shows "End of section" and "Next section: Talk 2. Press N.". [auto: smoke › "sections: Up next shows "End of section" with the next section named"]
  - AC-008.8 Given a section boundary, N takes the first slide of the next section live. [auto: smoke › "sections: N takes deck 3, slide 1, live"]
  - AC-008.9 Given a section boundary, Shift+N takes the previous section's first deck live. [auto: smoke › "sections: Shift+N goes back to deck 1, slide 1, live"]
  - AC-008.10 Given FROZEN, N and Shift+N move only the preview (no take). [none]
  - AC-008.11 Given a section, Remove section deletes only the row: decks and their order stay. [auto: smoke › "sections: Remove section deletes only the row; decks and their order are unchanged"]
  - AC-008.12 Given no sections left, the Prev section and Next section buttons hide. [auto: smoke › "sections: the section buttons hide again"]
  - AC-008.13 Given event data with sections, loading sanitizes them (drops invalid rows, clamps `at` to the deck count) and never loses a deck. [none]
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
- Acceptance:
  - AC-009.1 Given a fresh install, auto advance is off by default. [auto: smoke › "auto advance is off by default"]
  - AC-009.2 Given off and the last slide live, Next is disabled and Info says "Next stops here. Choose <deck> to continue.". [auto: smoke › "off: end of deck says Next stops, Next disabled"]
  - AC-009.3 Given off and the last slide live, PageDown and Space stay in the live deck. [auto: smoke › "off: PageDown and Space on the last slide stay in the live deck"]
  - AC-009.4 Given on and the last slide live, Info says "Next deck: <name>" and Next is enabled. [auto: smoke › "on: Next panel names the next deck, Next enabled"]
  - AC-009.5 Given on, PageDown on the last slide goes to the next deck's first slide. [auto: smoke › "on: PageDown on the last slide goes on to the next deck"]
  - AC-009.6 Given on, PageUp on the first slide goes back to the previous deck. [auto: smoke › "on: PageUp on the first slide goes back to the previous deck"]
  - AC-009.7 Given the switch is turned on, the setting is saved in settings.json. [auto: smoke › "auto advance saved in settings.json"]
  - AC-009.8 Given the switch is turned off, that is saved too. [auto: smoke › "turning it off is saved too"]
  - AC-009.9 Given on with sections, Next at the end of a section never crosses into the next section. [auto: smoke › "sections: Space on the last slide of a section does not cross into the next one"]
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
- Acceptance:
  - AC-010.1 Given a slide on air, the console header shows Off air left of Settings and the Controls tab has none. [auto: smoke › "Controls has no Off air button"]
  - AC-010.2 Given the Off air button (header or Home banner), the modal alert reads "Take <event> off air?" and "The output goes to STANDBY.". [auto: smoke › "the confirm names the event and says the output goes to STANDBY"]
  - AC-010.3 Given the header dialog opens, it has a destructive "Take off air" button and Cancel has the initial focus. [auto: smoke › "the header confirm says Take off air and opens with Cancel focused"]
  - AC-010.4 Given the dialog, its role is alertdialog. [auto: smoke › "the Off air question is a modal alert dialog"]
  - AC-010.5 Given the dialog, a click outside does not close it. [auto: smoke › "a click outside the Off air alert does not close it"]
  - AC-010.6 Given the dialog, Escape cancels and focus returns to the Off air button. [auto: smoke › "Off air alert: Escape cancels, Home keys stayed out, focus is back on the button"]
  - AC-010.7 Given the dialog, no show key reaches the console or Home (pop-outs included). [auto: smoke › "the Off air alert blocks show keys and ignores a click outside"]
  - AC-010.8 Given Cancel, the output stays live. [auto: smoke › "Cancel on the header Off air leaves the output live"]
  - AC-010.9 Given Take off air, the output returns to STANDBY (never Black), keeps the event's position, and no tab is live. [auto: smoke › "Off air returns the output to STANDBY, not Black, and no tab is live"]
  - AC-010.10 Given Off air was confirmed, the console tally reads STANDBY. [auto: smoke › "the console shows STANDBY after Off air"]
  - AC-010.11 Given nothing is on air, the header has no Off air button. [auto: smoke › "the header has no Off air button while nothing is on air"]
  - AC-010.12 Given the Home view while on air, the on-air banner shows. [auto: smoke › "Home shows the on-air banner"]
  - AC-010.13 Given the event on air is not the open event, the question names the on-air event. [none]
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

### F-011 Info and Slide strip
- Status: active
- Area: operator / panels
- Acceptance:
  - AC-011.1 Given the last slide of the last deck live with auto advance off, Info says "No next deck". [auto: smoke › "end of deck in Next panel"]
  - AC-011.2 Given auto advance on at the end of a deck, Info says "Next deck: <name>". [auto: smoke › "on: Next panel names the next deck, Next enabled"]
  - AC-011.3 Given a section boundary with auto advance on, Info shows the End of section card with "Next section: <name>. Press N.". [auto: smoke › "sections: Up next shows "End of section" with the next section named"]
  - AC-011.4 Given FROZEN, the Info panel shows the operator position, not the live slide's position. [auto: smoke › "frozen: Next panel shows the position"]
  - AC-011.5 Given the strip, it is a labelled region ("Slide strip"), not page contentinfo. [auto: smoke › "the strip is a labelled region, not page contentinfo"]
  - AC-011.6 Given a slide on air, its thumbnail label carries the role ("Slide n, live"). [auto: smoke › "thumbnail labels carry the role"]
  - AC-011.7 Given a focused thumbnail, Alt+ArrowRight moves it one place right and focus stays on it. [auto: smoke › "Alt+ArrowRight moves the focused thumbnail one place right"]
  - AC-011.8 Given a focused thumbnail moved with Alt+Arrow, focus follows the moved slide. [auto: smoke › "focus stays on the moved thumbnail"]
  - AC-011.9 Given Next and Prev from slide to slide, the Info card never flashes black. [auto: smoke › "Up next card never flashes black from slide to slide"]
  - AC-011.10 Given Next and Prev from the end card to a slide, the card never flashes black. [auto: smoke › "Up next card never flashes black from the end card"]
  - AC-011.11 Given a slide with speaker notes, the Notes panel shows them. [none]
  - AC-011.12 Given a video slide in the strip, its thumbnail carries a play mark. [none]
  - AC-011.13 Given a thumbnail, its accessible label is "Slide n" plus the role ("live", "frozen", "next", "operator position") and hidden/click-count words when they apply. [none]
- Code: src/renderer/src/components/UpNext.tsx, src/renderer/src/components/Strip.tsx, src/renderer/src/components/Slide.tsx, src/renderer/src/components/NotesPanel.tsx
- Tests:
  - src/renderer/src/model.test.ts
  - e2e/smoke.mjs › "end of deck in Next panel"
  - e2e/smoke.mjs › "Alt+ArrowRight moves the focused thumbnail one place right"
  - e2e/smoke.mjs › "Up next card never flashes black from slide to slide"
- Manual: docs/test-checklist.md › "Jendela operator yang didesain ulang (Windows)"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
- Changed:
  - 2026-12-17 the Up next panel is named Info (#103, owner approved)
  - 2026-12-17 in Preview, Info shows the running show with its own Prev and Next (F-049)
  - 2026-12-17, approved by owner: the Slide strip footer (deck name, count, legend) is removed; name and count show in the strip's tab row

### F-012 Errors name the problem and the recovery
- Status: active
- Area: operator / all
- Acceptance:
  - AC-012.1 Given a failed Next, a persistent role=alert notice shows main's message ("Could not read the slide. Choose the deck again, then try again.") under "Action failed. Program did not change.". [auto: smoke › "a failed Next shows a persistent role=alert notice with main's message"]
  - AC-012.2 Given the failed action, the Program is unchanged. [auto: smoke › "Program is unchanged after the failed action"]
  - AC-012.3 Given the notice, it stays until dismissed or the next success. [auto: smoke › "the notice stays until dismissed or the next success"]
  - AC-012.4 Given the next dispatch succeeds, the notice clears. [auto: smoke › "the notice clears on the next successful action"]
  - AC-012.5 Given any user-facing error, its message names the problem and the recovery action. [none]
  - AC-012.6 Given the notice, it is shown by text and icon (never by red, which is reserved for tallies) and has a Dismiss button. [none]
- Code: src/renderer/src/components/ActionError.tsx
- Tests:
  - e2e/smoke.mjs › "a failed Next shows a persistent role=alert notice with main's message"
  - e2e/smoke.mjs › "the notice clears on the next successful action"
- Manual: docs/test-checklist.md › "Persiapan"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

### F-049 Preview switch
- Status: active
- Area: operator / Decks, Program, Info, Slide strip
- Acceptance:
  - AC-049.1 Given any Program state, when any preview action except Put live runs, then no action is dispatched and `ProgramState` is unchanged. [auto: preview › "the take counter did not change while browsing"]
  - AC-049.2 Given a fresh start, then the switch is first in the Decks panel, reads Live and Preview, and Live is selected. [auto: preview › "a fresh start has Live selected"]
  - AC-049.3 Given a slide is on air, when Preview is selected, then the main panel is titled Preview and shows that slide, and Info shows the audience picture with Prev and Next. [auto: preview › "Preview titles the main panel Preview and shows the slide on air"]
  - AC-049.4 Given Preview, when a deck in Decks or a slide in the Slide strip is clicked, then the previewed slide changes and the output frame and `take` do not. [auto: preview › "HDMI and OMT showed the live slide in every sampled frame while decks were browsed"]
  - AC-049.5 Given Preview, when Space, ArrowRight, ArrowLeft, D or N is pressed, then the preview moves and the show does not. [auto: preview › "Space, arrows, D and N move the preview and not the show"]
  - AC-049.6 Given Preview, when PageDown is pressed, then the show advances once and the preview does not move. [auto: preview › "PageDown does not move the preview"]
  - AC-049.7 Given Preview, when B, `.`, K or F is pressed, then it acts on the show as in Live (K is covered by the unit test). [auto: preview › "B, . and F act on the show in Preview"]
  - AC-049.8 Given Preview and Bridgecast in the background, when a picked clicker key for Next is pressed, then the show advances and the preview does not move. [auto: preview › "a background clicker press advances the show, not the preview"]
  - AC-049.9 Given Preview, when Next in Info is clicked, then the show advances and the preview does not move. [auto: preview › "Next in Info advances the show and not the preview"]
  - AC-049.10 Given Preview on a slide that is not on air, when Put live is clicked, then that slide is on the output and the switch reads Live. [auto: preview › "Put live puts the slide on the output and the switch is back on Live"]
  - AC-049.11 Given the previewed slide is on air and visible, then the button reads "On air" and is disabled. [auto: preview › "on the slide that is on air Put live reads On air and is disabled"]
  - AC-049.12 Given Black, KV or Freeze is on, then Put live names what it will turn off, and one click leaves it off with the previewed slide on the output (KV is covered by the unit test). [auto: preview › "Put live names Black and Freeze, and one click turns both off"]
  - AC-049.13 Given the previewed web page is not Ready, then the button is disabled and reads "Web page not ready". [auto: preview › "Put live is disabled for a web page that is not ready"]
  - AC-049.14 Given Preview, then the shared alert names what the audience sees and offers Back to Live with no close button, and it stays with Decks, Slide strip and Info closed. [auto: preview › "the notice stays with Decks, Slide strip and Info closed"]
  - AC-049.15 Given Preview and Info closed, popped out or a hidden tab, then the running show is in view in the main window with Prev and Next (automated for Info closed). [auto: preview › "with Info closed the running show is in a corner box with Prev and Next"]
  - AC-049.16 Given Preview, when the switch or a Preview button was just clicked and Space is pressed, then Space acts once, on the preview, and does not press the button again. [auto: preview › "Space right after the switch or a Preview button acts once, on the preview"]
  - AC-049.17 Given a layout saved before the panel was renamed, when the app starts, then it loads and the `up-next` panel is titled Info. [auto: preview › "a layout saved before the rename loads with the panel titled Info"]
  - AC-049.18 Given the previewed slide cannot be drawn, then it reads "This slide can't be shown here." with Try again, and the output is unchanged. [auto: preview › "a slide that cannot be drawn says so and offers Try again"]
  - AC-049.19 Given the previewed deck is deleted or another event is opened, then Preview shows a slide of a deck in the open event or returns to Live, and the output is unchanged by it. [auto: preview › "opening another event returns to Live"]
  - AC-049.20 Given a previewed video slide, then its poster is shown, no `<video>` element is created for it and no sound starts. [auto: preview › "a previewed video slide is its poster with the duration and no <video> element"]
  - AC-049.21 Given a previewed animated PowerPoint slide, then its picture is shown and no command reaches the slide show engine. [auto: preview › "previewing an animated PowerPoint deck opens nothing in the slide show engine"]
  - AC-049.22 Given a previewed web deck that is not on air, then its snapshot is shown and no capture of the page is opened. [auto: preview › "a previewed web deck is its snapshot and opens no capture"]
  - AC-049.23 Given OMT is running, when decks are browsed in Preview, then the network frames keep showing the live slide. [auto: preview › "HDMI and OMT showed the live slide in every sampled frame while decks were browsed"]
  - AC-049.24 Given a 1024x640 window in Preview, then the notice, Put live and Black are visible without scrolling. [auto: preview › "at 1024x640 the notice, Put live and Black are visible without scrolling"]
  - AC-049.25 Given Preview, then the audience picture has the outline of the Program monitor, and a previewed slide that is not on air has the dashed blue outline of Next, in the main panel and in the Slide strip. [auto: preview › "a previewed slide that is not on air has the dashed outline, in the panel and the strip"]
  - AC-049.26 Given Preview on a deck that is not on air, then its row has a neutral background and the live deck row keeps the accent. [auto: preview › "the previewed deck row is neutral and the live deck row keeps the accent"]
- Code: src/renderer/src/preview.ts, src/renderer/src/components/PreviewViews.tsx, src/renderer/src/App.tsx, src/renderer/src/components/Program.tsx, src/renderer/src/components/TransportBar.tsx, src/renderer/src/components/Library.tsx, src/renderer/src/components/Strip.tsx, src/renderer/src/components/UpNext.tsx
- Tests:
  - src/renderer/src/preview.test.ts
  - e2e/preview.mjs › "Space, arrows, D and N move the preview and not the show"
  - e2e/preview.mjs › "HDMI and OMT showed the live slide in every sampled frame while decks were browsed"
- Manual: docs/test-checklist.md › "Persiapan"
- Spec: docs/superpowers/specs/2026-12-16-check-mode-design.md
