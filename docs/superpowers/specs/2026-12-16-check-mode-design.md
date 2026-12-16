# Preview switch

Date: 2026-12-17. Status: approved by the owner on 2026-12-17, with the colour and component corrections
written in here. Issue: #103. This replaces two earlier drafts (a mode on the C key, and a separate Check
panel). Feature reference: Stagecast, ideas only. There are no open questions.

## Settled by the owner

- Up next is called **Info**.
- After **Put live** you are back in **Live**.
- For a clicker that sends arrow keys, the text in the notice is enough for the first version.
- Nothing gets its own colour for Preview. Controls look the same in Live and in Preview, with the accent
  colour for whatever is selected or primary. Only the chips differ.

## In plain English

At the top of the Decks panel there is a switch: **Live** on the left, **Preview** on the right.

**Live** is Bridgecast as it is today.

**Preview** lets you look at any slide of any deck while the show keeps running. The audience sees
nothing of it. When you pick Preview:

- The big panel stops saying Program and says **Preview**. It shows the slide you are looking at.
- The **Slide strip** changes to the deck you are looking at. Click any slide. Only the preview moves.
- The **show** moves over to the right, into the panel that used to be called Up next (now **Info**).
  It has its own small Prev and Next.
- Your **keyboard** moves the preview. **PageDown and PageUp** move the show, and so does the clicker.
- **Put live** sends the slide you are looking at to the audience.
- **Black, KV and Freeze** still act on the show, always. Freeze becomes a smaller button.

```
Live                                         Preview
┌─────────────┬────────────────┬─────────┐   ┌─────────────┬────────────────┬─────────┐
│[Live]Preview│ LIVE  Program  │ Info    │   │ Live[Preview│ PREVIEW        │ Info    │
│             │ ┌────────────┐ │ ┌─────┐ │   │             │ ┌────────────┐ │ ┌─────┐ │
│ Opening  ●  │ │ what the   │ │ │next │ │   │ Opening  ●  │ │ the slide  │ │ │LIVE │ │
│ Closing     │ │ audience   │ │ └─────┘ │   │ Closing  ◆  │ │ you look   │ │ └─────┘ │
│             │ │ sees       │ │         │   │             │ │ at         │ │ ◀     ▶ │
│             │ └────────────┘ │         │   │             │ └────────────┘ │         │
│             │ ◀ 03/06 ▶      │         │   │             │ ◀ 03/05 ▶ [Put live]     │
│             ├────────────────┤         │   │             ├────────────────┤         │
│             │ [1][2][3][4]   │         │   │             │ [1][2][3][4]   │         │
│             │ the show       │         │   │             │ the preview    │         │
└─────────────┴────────────────┴─────────┘   └─────────────┴────────────────┴─────────┘
```

How you know which one you are in: the switch says Preview, the title has a **PREVIEW** chip, the
previewed slide has a PREVIEW chip in the Slide strip, and the app's usual alert above the picture says
**"The audience still sees Opening keynote, slide 3."** with a **Back to Live** button.

## How the owner's words were read

- "Yang kiri langsung, yang kanan preview" is read as the order of the switch: Live on the left, Preview
  on the right. In Preview the running show also ends up on the right of the screen, in Info, as
  described in the same message.
- "Slide strip jangan ada di preview, langsung berubah aja" is read as: no second strip. The one strip
  that exists changes to the previewed deck.

## The clicker risk

A clicker is a keyboard to the computer.

- **Bridgecast in the background** (another window has focus): the app catches the clicker keys itself
  and sends them to the show. Preview changes nothing here.
- **Bridgecast is the front window:** the keys arrive as ordinary key presses. A clicker that sends
  PageDown still moves the show. A clicker that sends **Right, Down or Space moves the preview, and the
  show does not move**. The speaker clicks, nothing happens on the screen, and they click again.

The simplest reduction, and all the first version does: the notice says "Arrows move the preview.
PageDown moves the show.", and the field checklist gets a line to press the real clicker once in Preview
before doors open. Switching back to Live removes the risk completely.

---

Everything below is technical detail.

## 1. The switch

A two-part segmented control (the same component as Transition in Deck settings) is the first row of the
Decks panel, above the toolbar. Values: Live, Preview. It is not a dock panel and adds none. There is no
keyboard shortcut for it. It has its normal selected state: Live and Preview look the same when selected.
It does not take focus on a mouse click (the pattern of AC-042.8), so Space
right after a click still reaches the key handler.

If Decks is closed, **Back to Live** in the notice is the way out. To enter Preview, Decks has to be open.

## 2. State

```ts
type PreviewPosition = { deckId: string; file: string } | null // null = Live
```

- Local state of the operator window, shared by its panels (the dock is one React tree, pop-outs
  included). It is not in `ProgramState`, is never sent over IPC and is not saved. Output windows render
  from `ProgramState`, so there is no path from a preview position to an output.
- Held by slide file, not index, so a reorder does not move it.
- Logic is a pure reducer, `reducePreview(position, action, decks)`, in a `.ts` file with node tests.
- **Put live is the only crossing.** It dispatches one new Program action through the existing
  `program:dispatch`: `take { deckId, file }`. It goes through `AppState.dispatch`, so the web ready gate
  and the engine gate apply.

One test proves the boundary: the preview controller gets a spy for `dispatch`; every member of the
preview action union (typed so a new member without a sample is a compile error) runs through it, and
the spy has no calls. A second test asserts that Put live makes exactly one call, with `take`.

## 3. What each panel shows

| | Live (today) | Preview |
|---|---|---|
| Main panel title | LIVE chip, deck, "/ Program" | PREVIEW chip, previewed deck, "/ Preview" |
| Main picture | Program monitor with its live outline | Previewed slide with the dashed blue outline of Next (not on air), or the solid live outline when it is the slide on air. The Program monitor stays mounted behind it, so sound, capture and the web ready gate do not restart |
| Between title and picture | Alerts, when there are any | The notice (below), in the same place as the other alerts |
| Line under the picture | Audience line, next, transition, zoom | Empty. No zoom |
| Transport row | Prev, position, Next, Freeze, KV, Black, sound | Prev and Next of the preview (Next stays the accent primary), preview position, **Put live**, then Freeze, KV, Black, sound, unchanged |
| Decks list | Live row: accent style and LIVE mark | Live row unchanged. The previewed deck's row gets a neutral darker background, a neutral bar (grid: neutral ring) and a PREVIEW chip. If it is the live deck, the row stays as it is |
| Slide strip | The show's deck, LIVE and NEXT | The previewed deck. The previewed slide gets the dashed blue outline of Next and a PREVIEW chip. No NEXT mark and no Next legend. The slide on air keeps its ring and LIVE chip if it is in this deck |
| Info (was Up next) | What the next press shows, Prev deck and Next deck | The running show: the audience picture with its tally chip (LIVE, BLACK, KV, FROZEN), deck, position, its own Prev and Next. A muted copy |
| Deck settings, Audio | The show | The show, unchanged |
| Notes | Notes of the show's slide | Notes of the previewed slide |

**Telling live and previewed apart:** the accent marks the deck on air. The previewed deck row is neutral
(owner, 2026-12-17) with the PREVIEW chip (blue, eye). Picture outlines have one meaning each (owner,
2026-12-17): solid accent is what the audience sees now, dashed blue is not on air. A previewed slide
that is also on air takes the solid accent outline.

### The notice

The notice is the app's existing persistent alert: `Alert` from
`src/renderer/src/components/ui-v2/patterns/alert.tsx`, rendered with the other alerts in `stageNotices`
(`App.tsx`), under the Program title row. It is the one shared alert, already used by the HOLD warning,
the PowerPoint fallback warning, the capture warning, action errors and others. Preview adds no alert
component and no alert style.

- `tone` gray (the default), icon `Eye`, `role="status"`.
- Title: "The audience still sees Opening keynote, slide 3." At STANDBY: "Nothing is on air."
- Description: "Arrows move the preview. PageDown moves the show."
- Action: `Button`, `color="secondary"`, `size="sm"`, "Back to Live". No `onDismiss`, so no close button.
- It stays for as long as Preview is on, including when Decks, the Slide strip and Info are closed.

The message that appears when Black is turned on is not this component: it is a toast in
`TransportBar.tsx` that times out. It does not change, and the Preview notice does not copy it.

**When Info is not visible in the main window** (closed, popped out, a tab behind another tab), the
running show appears as a small box in the top right corner of the main picture, with the same tally
chip, Prev and Next. It goes away when Info is visible again. This holds at every window size, including
when the narrow layout has merged the side columns into tabs.

## 4. Renaming Up next

- The title in the panel registry (`panels.ts`) changes to **Info**. The panel id stays `up-next`. Panel
  titles come from the registry, so saved layouts, presets and the stored working layout keep working
  with no migration.
- Today the panel titles its own content "Preview" while the show is frozen and the operator looks ahead.
  That label changes to **Frozen**, so Preview means one thing in the app.
- Docking rules, templates and presets do not change.

## 5. Every key in Preview

| Key | Owner |
|---|---|
| Space | Preview: next slide |
| → and ↓ | Preview: next slide |
| ← and ↑ | Preview: previous slide |
| PageDown | **Show:** next |
| PageUp | **Show:** previous |
| D / Shift+D | Preview: next / previous deck |
| N / Shift+N | Preview: next / previous section |
| B and `.` | **Show:** Black. Black always acts on the show |
| K | **Show:** KV |
| F | **Show:** Freeze |
| Background clicker, any picked key | **Show** |

The existing guards stay: nothing fires while typing, under a modal, on Home, during the tour or on key
repeat. In Live every key does what it does today. Preview's Prev and Next skip hidden slides and stop at
the ends of the deck; they do not cross decks and do not read auto advance.

## 6. Every click target in Preview

| Click | Owner |
|---|---|
| A deck or section in Decks | Preview |
| A slide in the Slide strip | Preview |
| Prev and Next in the main panel | Preview |
| **Put live** | Show |
| Freeze, KV, Black, Undo in the Black toast, "Show on air" on the KV tile | Show |
| Prev and Next in Info, or in the corner box | Show |
| Sound controls, Audio panel | Show |
| Deck settings | Show's deck |
| Outputs in the header, Off air, Resume on a web or PowerPoint notice | Show |
| The switch, Back to Live | Neither. They only change what you see |
| Add, rename, reorder, delete decks; layout controls; tabs | As today. They do not move either side by themselves |

Not available in Preview, and back as soon as you return to Live: zoom (buttons and Ctrl+wheel), the
media bar, Interact (turned off on entering), Prev deck and Next deck in Info.

While Freeze is on, Prev and Next in Info are disabled, because moving while frozen does not reach the
audience. PageDown keeps its frozen behavior from today.

## 7. Put live

- Takes the previewed slide on air with the current transition, then switches to Live. Program, the
  Slide strip, Info and the operator position follow it, so the next Space continues from that slide.
- With Black on, the button reads **"Put live, Black off"**; with KV on, **"Put live, KV off"**; with
  Freeze on, **"Put live, unfreeze"**. With more than one, it names each: "Put live, Black off, unfreeze".
  One press does all of it. `take` clears `black`, `kv` and `frozen`.
- If the previewed slide is on air and visible, the button reads **"On air"** and is disabled.
- If the slide is already `shown` behind Black, KV or Freeze, the take counter does not change, so a
  video does not replay and an animation does not reset.
- A web page that is not Ready: the button is disabled and reads "Web page not ready". If a gate refuses
  the take anyway, nothing changes on air, the usual error notice shows and Preview stays on.
- No confirmation and no keyboard shortcut.

## 8. Lifecycle

| Situation | Result |
|---|---|
| Switching to Preview | Starts at the slide on air; at STANDBY, at the operator's position, or slide 1 of the first deck with slides |
| The show moves on | The preview does not move. It never follows the show |
| Back to Live, or the switch to Live | Preview is dropped. The next Preview starts at the slide on air again |
| App restart, event switch | Live |
| Event has no decks | Preview is disabled, tooltip "Add a deck first" |
| Loading | The slide's thumbnail until the full picture is drawn |
| The slide cannot be drawn | "This slide can't be shown here." with Try again. No effect on the show: no HOLD, no fallback, no engine restart |
| Previewed slide deleted | The nearest remaining slide of the deck |
| Previewed deck deleted | The slide on air, or slide 1 of the first deck with slides; Live if none is left |
| Off air | No change. Preview works at STANDBY too; the notice reads "Nothing is on air." |

## 9. Deck types, first version

Still pictures only. Preview starts no video decoder, no page capture and no PowerPoint work, so it
cannot slow or disturb the show.

| Deck type | In Preview | Later, if wanted |
|---|---|---|
| PDF | The page, drawn by `PdfLayer` | Zoom |
| PowerPoint without animations | As its Vector or Still playback draws it | Zoom |
| PowerPoint with animations | The slide's picture, fully built, with "Animations don't play here." | Animations through a second copy, only after a Windows test: `Audio.cs` captures the whole PowerPoint process, and the bridge's single command queue could delay a speaker's Next |
| Image | The image | Zoom |
| Video slide or file | The poster, with the duration | A muted local player |
| Web page | The deck's last snapshot, with "Snapshot. Use Prepare to work in the page." | A running view of a page that is not on air |

## 10. Freeze

Freeze becomes an icon-only button (snowflake, accessible name "Freeze", tooltip "Freeze (F)"). The F
key, the FROZEN tally, hold, unfreeze and the web ready gate on unfreeze do not change.

## 11. Components and mockups

Every visible element reuses something the app already has. No new component, no custom style, no
Untitled UI PRO.

| Element | Existing component |
|---|---|
| Live / Preview switch | The segmented control of Transition and Display mode in Deck settings (`radio-toggle-group`) |
| PREVIEW chip (title, deck row, strip) | `BadgeWithIcon`, `pill-color`, `blue`, icon `Eye` (the PREVIEW row of Status badges in `DESIGN.md`) |
| LIVE chip (strip, Info, corner box) | `BadgeWithDot`, `pill-color`, `brand`, as today. Deck rows keep their existing LIVE mark |
| BLACK, KV, FROZEN chips in Info | The existing status badges |
| Notice | `Alert`, `ui-v2/patterns/alert.tsx` |
| Back to Live | `Button`, secondary, sm (the action button of that alert) |
| Put live | `Button`, primary, the size of the other transport buttons |
| Prev and Next, main panel | The existing transport buttons, unchanged |
| Prev and Next, Info and corner box | `Button`, secondary |
| Freeze, icon only | `ButtonWithTooltip`, secondary, icon `Snowflake01` |
| KV, Black, sound controls | Unchanged |
| Previewed deck row | The existing neutral style of the current deck row |
| Previewed slide in the strip and the main panel | The existing dashed blue outline of the NEXT slide |
| Live picture in Info | The existing Up next preview box, with the existing live outline |
| Corner box | The same contents as Info, on the existing Raised surface (ring + lg shadow) |
| "Can't be shown here", Try again | The existing empty state and `Button`, secondary |

Four pictures, composed on the current app with its real components and kept out of the repository: Live
in dark at 1440x900, Preview in dark at 1440x900 (another deck previewed, shows the two deck rows),
Preview in light at 1440x900 (same deck previewed, shows the two slides in one strip), Preview in dark at
1024x640.

## 12. Features that change

New: **F-049 Preview switch** in `docs/features/show-control.md`.

| Feature | Change |
|---|---|
| F-000 Never on screen | New AC: nothing shown in Preview is on any output |
| F-001 Transport bar | Smaller Freeze (AC-001.2); Put live in Preview |
| F-002 Tally and Program state | AC-002.11 wording: Preview exists; the frozen look-ahead is labelled Frozen |
| F-004 Freeze | Button size only |
| F-011 Up next | Named Info; shows the running show in Preview |
| F-043 Dockable layout | The panel name in AC-043.1. No rule changes |

The Keys and Clicker features get one line each pointing at the key table in section 5. `PRODUCT.md` says
"no separate Preview bus", in Positioning and in Non-goals; both change. The colour and component rule is
already in `DESIGN.md`, under Consistency.

## 13. Acceptance criteria

For F-049. Tags are `[none]` here; each PR replaces them with the check it adds.

- AC-049.1 Given any Program state, when any preview action except Put live runs, then no action is dispatched and `ProgramState` is unchanged. [none]
- AC-049.2 Given a fresh start, then the switch is first in the Decks panel, reads Live and Preview, and Live is selected. [none]
- AC-049.3 Given slide 3 is on air, when Preview is selected, then the main panel is titled Preview and shows that slide, and Info shows the audience picture with Prev and Next. [none]
- AC-049.4 Given Preview, when a deck in Decks or a slide in the Slide strip is clicked, then the previewed slide changes and the output frame and `take` do not. [none]
- AC-049.5 Given Preview, when Space, ArrowRight, D or N is pressed, then the preview moves and the show does not. [none]
- AC-049.6 Given Preview, when PageDown is pressed, then the show advances once and the preview does not move. [none]
- AC-049.7 Given Preview, when B, `.`, K or F is pressed, then it acts on the show as in Live. [none]
- AC-049.8 Given Preview and Bridgecast in the background, when a picked clicker key for Next is pressed, then the show advances and the preview does not move. [none]
- AC-049.9 Given Preview, when Next in Info is clicked, then the show advances and the preview does not move. [none]
- AC-049.10 Given Preview on a slide that is not on air, when Put live is clicked, then that slide is on the output and the switch reads Live. [none]
- AC-049.11 Given the previewed slide is on air and visible, then the button reads "On air" and is disabled. [none]
- AC-049.12 Given Black, KV or Freeze is on, then Put live names what it will turn off, and one click leaves it off with the previewed slide on the output. [none]
- AC-049.13 Given the previewed web page is not Ready, then the button is disabled and reads "Web page not ready". [none]
- AC-049.14 Given Preview, then the shared `Alert` names the deck and slide the audience sees and offers Back to Live with no close button, and it stays with Decks, Slide strip and Info closed. [none]
- AC-049.15 Given Preview and Info closed, popped out or a hidden tab, then the running show is in view in the main window with Prev and Next. [none]
- AC-049.16 Given Preview, when the switch or a Preview button was just clicked and Space is pressed, then Space acts once, on the preview, and does not press the button again. [none]
- AC-049.17 Given a layout saved before this change, when the app starts, then it loads unchanged and the `up-next` panel is titled Info. [none]
- AC-049.18 Given the previewed slide cannot be drawn, then it reads "This slide can't be shown here." with Try again, and the output is unchanged. [none]
- AC-049.19 Given the previewed deck is deleted or another event is opened, then Preview shows a slide of a deck in the open event or returns to Live, and the output is unchanged by it. [none]
- AC-049.20 Given a previewed video slide, then its poster is shown, no `<video>` element is created for it and no sound starts. [none]
- AC-049.21 Given a previewed animated PowerPoint slide, then its picture is shown and no command reaches the slide show engine. [none]
- AC-049.22 Given a previewed web deck that is not on air, then its snapshot is shown and no capture of the page is opened. [none]
- AC-049.23 Given OMT is running, when decks are browsed in Preview, then the network frames keep showing the live slide. [none]
- AC-049.24 Given a 1024x640 window in Preview, then the notice, Put live and Black are visible without scrolling. [none]

## 14. PRs, in order

Two. Each leaves `main` releasable.

1. **Groundwork.** `take { deckId, file }` in the reducer with its tests (Black, KV, Freeze, same slide,
   web gate), the smaller Freeze button, and the Info rename with the Frozen label. F-001, F-002, F-004,
   F-011, F-043.
2. **Preview switch.** The switch, the preview reducer and boundary test, the panels in Preview, keys,
   Put live, the corner box, e2e, the field-checklist line for the clicker. F-049, `PRODUCT.md`,
   `DESIGN.md`.

Later, each on its own and only if the owner wants it: zoom in Preview, muted video in Preview, a running
view of web pages, a setting for clickers that send arrows, and the PowerPoint animation test.
