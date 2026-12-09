# Show controls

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
  - Freezing needs a slide on the output. Unfreezing is always possible, except while the frozen output is a web page that is not Ready (and not hidden by Black or KV): it is refused, the output stays frozen on the last good frame, and the Freeze button says "Web page not ready".
- Code: src/shared/program.ts, src/main/state.ts, src/renderer/src/model.ts, src/renderer/src/components/TransportBar.tsx, src/renderer/src/components/UpNext.tsx
- Tests:
  - src/shared/program.test.ts
  - src/main/state.test.ts
  - src/renderer/src/model.test.ts
  - e2e/smoke.mjs › "F shows FROZEN"
  - e2e/smoke.mjs › "unfreeze keeps slide 2 on the output; the position returns to 2 / 3"
  - e2e/smoke.mjs › "frozen: Next panel titled Preview"
- Manual: docs/test-checklist.md › "Jendela operator yang didesain ulang (Windows)"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
- Changed:
  - 2026-10-08 unfreeze keeps the held slide live (before, unfreeze took the preview live)
  - 2026-12-09 unfreeze is refused while the frozen web page is not Ready (issue #45; before, a page reloaded while frozen went live loading or blank)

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
