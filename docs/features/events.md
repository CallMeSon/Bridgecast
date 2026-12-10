# Events

### F-035 Events, tabs and the on-air event
- Status: active
- Area: operator / header
- Behavior:
  - Open events are a tab list in the header (up to 8) with an icon-only live tag on the on-air tab; New opens the New event dialog. There is no Event menu.
  - Tabs and Home never change the output, including the canvas and the KV: the on-air event's tab cannot be closed (no ×, Delete and middle click are ignored) and is reopened if it goes missing. The air event changes only when a slide, KV or web page of another event is taken.
  - The app always starts on Home with no event tab open. The Home button only opens Home; a tab, an event card or "Back to console" switches back to the console.
  - A tab shows its full name in a tooltip. Overflowing tabs collapse.
  - A "Header buttons" menu in the console header shows or hides Clicker, HDMI, OMT, NDI, Sound and Canvas; all on by default, saved in settings.json. HDMI, OMT and NDI show their state with the dot only; a word appears for a warning or error.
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
  - 2026-12-11 header buttons can be hidden, On/Off words removed from the chips; approved by owner

### F-036 Home
- Status: active
- Area: operator / Home
- Behavior:
  - Event browser with Recent (last-opened time), All and Archive, search and grid or list view; Archive, Unarchive and Delete in the card menu. A first run opens on Home with the Welcome hero and a Getting started checklist.
  - N (new event) and / (search) work on Home; Settings > Appearance > Single-key shortcuts turns them off (on by default).
  - When something is on air Home shows an on-air banner (Back to console is primary, Off air asks for confirmation).
  - New event is always a primary button, also next to Open console or Back to console. The search field has a clear button; Escape clears it.
  - Delete asks first, naming the event, then removes the event, its decks (slides and originals) and its KV from this PC. It is disabled while the event is on air. The Home header shows only brand, Home, New and Settings.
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
