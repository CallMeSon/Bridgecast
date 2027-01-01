# Subsystem: operator UI

The operator console: one window with dockable panels, a header of output chips, event
tabs and Home, plus the keyboard and clicker that run a show. Visual rules are in
[`DESIGN.md`](../../DESIGN.md); this document is about how the UI is put together.

## Pieces

| Area           | Modules                                                                                                                                                                           |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Entry          | `src/renderer/src/main.tsx` → `App.tsx`                                                                                                                                           |
| Console panels | `src/renderer/src/dock/` (`DockArea`, `panels`, `panel-components`, `saved-layouts`, `use-layouts`, `layout-saver`, `popout-window`, `resize`, `HeaderActions`, `ConsoleContext`) |
| Header / shell | `components/Header.tsx`, `ViewMenu.tsx`, `OutputMenu.tsx`, `EventTabs.tsx`, `Controls.tsx`, `OffAirButton.tsx`, `UpdateBanner.tsx`                                                |
| Program column | `components/Program.tsx`, `TransportBar.tsx`, `Strip.tsx`, `UpNext.tsx`, `Slide.tsx`                                                                                              |
| Decks          | `components/Library.tsx`, `DeckPanel.tsx`, `DeckSettings.tsx`, `SectionRow.tsx`                                                                                                   |
| Home           | `components/Home.tsx`, `GettingStarted.tsx`, `src/renderer/src/home.ts`                                                                                                           |
| Audio          | `components/AudioMixer.tsx`, `AudioMeter.tsx`, `MixerFader.tsx`, `VolumeSlider.tsx`                                                                                               |
| Dialogs        | `components/NewEventDialog.tsx`, `AddWebDialog.tsx`, `LayoutDialog.tsx`, `EventCanvasDialog.tsx`, `AppTour.tsx`                                             |
| Design system  | `components/ui/` (Base UI + Tailwind 4)                                                                                                                                           |
| Styles         | `src/renderer/src/styles/`                                                                                                                                                        |

## Window model

- One **operator window** holds the whole UI (Home and event tabs).
- Panels can **pop out** into their own window (`popout.html`, same React tree). The
  pop-out keeps working with the keyboard and keeps updating (meters move) when the main
  window is minimized; it is moved back onto a connected display if its monitor is gone.
- The output windows and Prepare window are separate renderer windows (see
  [architecture.md](../architecture.md)).

Pop-outs are `operator` role windows. Only the `popout.html` URL is allowed to open
(`popout-policy.ts`), and panels never touch the global `window` (`window-safety.test.ts`)
so they work in both windows.

## Console: dockable panels

The console is a [dockview](https://dockview.dev) area with seven panels:

| Panel         | Content                                            | Locked  |
| ------------- | -------------------------------------------------- | ------- |
| Program       | Monitor, meta line, transport, slide strip         | **Yes** |
| Decks         | Deck list, sections, KV well, Add files / Web page | No      |
| Slide strip   | Timeline of the open deck                          | No      |
| Up next       | What Next will take (Preview while frozen)         | No      |
| Deck settings | Transition and deck options                        | No      |
| Notes         | Speaker notes                                      | No      |
| Audio         | The mixer                                          | No      |

Rules:

- Panels can be dragged between the slots of five fixed templates (`dock/templates.ts`), stacked as tabs, resized by their edges, popped out and
  closed. Program cannot be closed, moved, popped out, hidden or stacked with another
  panel; nothing dropped on it joins it.
- A panel header has two buttons: Pop out (Dock back inside a pop-out) and Close. Tabs have
  no X.
- Layouts are chosen in the Layout dialog (View chip): presets **Default**, **Audio**, plus saved layouts (name 1–40
  characters, preset names reserved) with save, rename, delete, reset. The screen keeps
  its last layout and open pop-outs across restarts.
- Unsaved changes are asked about before switching layouts (Save as / Discard). A layout
  from a newer version is read-only; an unreadable one is listed as broken and can only be
  deleted.
- A layout change never touches Program, HOLD, what is on air or sound.
- Known limits: a pop-out on the HDMI display sits behind Program (it never covers it);
  a reopened Decks or Slide strip returns at its default size.

## Header

Left to right (52 px tall):

- brand, **Home** (grid icon), open-event tabs (up to 8, overflow menu, the on-air tab is
  sticky and cannot be closed), **New** event;
- the **clicker chip**: `Clicker`, `Keys taken`, `Keys free` or `Clicker off`; one click
  toggles the feature;
- the **View chip** (console only): opens the layout menu;
- five output chips: **HDMI**, **OMT**, **NDI**, **Sound**, **Canvas** (mono size). Each
  opens a 372 px popover with its settings; one at a time; Esc or an outside click closes
  it; while open it owns the keyboard;
- **Off air** (while on air; asks in a modal alert, Cancel focused) and the **Settings**
  gear.

The theme switch lives in Settings, not in the header. An update chip shows beside the gear when
a newer version is announced.

## Program column and transport

The Program monitor is a 16:9 black frame with an accent tally ring when something is on
air. Under it, one slim transport bar, never two:

```
[ Prev | 03 / 12 | Next ]  │ Freeze  KV  Black  │  …  sound cluster
```

- Prev/Next are stock 32 px chevrons; Next is primary.
- Freeze/KV/Black are hold buttons with key caps.
- The sound cluster holds the output meter, the live deck's level, the Monitor toggle and the
  output mute.
- Black on shows a 4-second toast with Undo and the B key cap.

Below the transport, the slide strip is the timeline: 140 px thumbnails, live ring, next
ring, slide numbers, and a 48 px bar with the deck name, count and ring legend.

## Home

A page on the Ground colour: a compact hero, an on-air banner (state tag, deck and slide,
event name, Back to console), a toolbar (search, New event), underlined tabs (Recent, All
events, Archive) with a filter menu and grid/list toggle, then event cards. The events
first list puts the on-air event first. Empty and no-match states say what is wrong and
offer Clear search and filter / New event. Home pauses Space, F, B and K and says so.

Home keys: `N` New event, `Esc` Back to console, `/` search.

## Keyboard and clicker

Show keys (while a Bridgecast window has focus):

| Key                   | Action                  |
| --------------------- | ----------------------- |
| Space, →, ↓, PageDown | Next                    |
| ←, ↑, PageUp          | Prev                    |
| `F`                   | Freeze                  |
| `B` or `.`            | Black                   |
| `K`                   | KV                      |
| `N` / `Shift+N`       | Next / previous section |
| `D` / `Shift+D`       | Next / previous deck    |

While a web page is live, Next/Prev go to the page; leaving it is deliberate: `D`,
`Shift+D`, `N`, `Shift+N`, `B`, `K`. Esc turns Interact off. Ctrl+wheel zooms Program.

Rules:

- Keys belong to the focused window. While a dialog is open (New event, a layout dialog),
  show keys are ignored in every window, pop-outs included; the background clicker still
  steps.
- On the Settings page the clicker keys keep working for Next, Previous and Black, in every
  window (`settings-keys.ts`); a key the focused control uses stays with the control, and
  after a mouse press the menu, choices and lists give up the focus.
- The first-run tour owns the keys while it is open.
- The clicker chip toggles the **background clicker**: with it on (default) and something
  on air, the chosen clicker keys drive the Program while another app has focus. On
  Windows a keyboard hook helper (`key-bridge.exe`) takes them, including keys injected by
  vendor clicker software (not while an administrator app is focused). Elsewhere global
  shortcuts are used, which some apps can still bypass. Keys are claimed only while no
  Bridgecast window is focused, so there is never a double step. Off air (STANDBY) the
  keys belong to other apps. Each global-shortcut press re-checks the on-air gate.

Clicker keys are configurable in Settings (default: PageDown/Right/Down = Next,
PageUp/Left/Up = Prev; B/./F5/Esc = Black, off by default).

## Settings and appearance

The gear in the header opens `SettingsPage`, a page under the header; the console stays
mounted and hidden behind it. Parts, in a side menu (a select below 1024 px): **Appearance**
(Theme Auto/Light/Dark, Panel style, Accent presets + custom, Reduce motion), **Header
buttons**, **Shortcuts and clicker**, **Sound** (device, Monitor device, Sound to),
**PowerPoint files** (player in the Rust app, import format on Linux), **Web pages**
(Chrome for web pages, Linux), **Website accounts** (Rust app on Windows) and **Updates and
version** (version, update status and release notes, Show the tour again). `settings-parts.ts`
lists the parts; each section file gives its rows as data, so the search
(`settings-search.ts`) reads the same rows the page draws. "Back to app", the gear again and
Escape go back; Escape clears the search first.

Theme and accent are applied before first paint (`theme.ts`, `appearance.ts`); the default
theme follows the OS.

## First-run tour

With no events yet and the tour not done on this machine, three cards explain the app,
then three spotlights point at New event, Add files and the Add web page dialog. Skip or
Escape ends it; Settings → Updates and version → Show the tour again replays it.

## Tests

E2E suites: `smoke`, `layout`, `dock`, `popout`, `layouts`, `settings`, `tour`, `clicker`,
`mixer`, `new-event`. Unit tests exist for the pure parts of every panel model
(`dock/panels.test.ts`, `model.test.ts`, `home.test.ts`, `mixer-model.test.ts`,
`tab-overflow.test.ts`, …).
