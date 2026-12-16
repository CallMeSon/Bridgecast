# Check panel

Date: 2026-12-17. Status: draft for owner approval. Issue: #103. This replaces the earlier draft, which
was a mode turned on with a key; the owner asked for a dock panel instead. Feature reference:
Stagecast, ideas only.

## Questions for the owner

1. **Where the panel sits.** A: next to Program, both visible. B: a second tab on top of Program, one
   visible at a time (both are drawn below).
   **Recommendation: A.** The show stays in full view while you check. In B the show shrinks to a
   thumbnail exactly while you are looking at something else.
2. **Is Check open from the start?**
   **Recommendation: no.** Nobody's console changes after the update. You open it once from the Layout
   window, like any other panel, and Bridgecast remembers it.
3. **Should the keyboard ever move Check?**
   **Recommendation: no.** A clicker sends the same keys as a keyboard, so if arrows could move Check,
   a speaker's click could move Check and not the show. Check is moved with its own buttons and its
   own slides.

## In plain English

Check is a new panel next to Program. You look at any slide of any deck there, while the show keeps
running. The audience never sees it. One button, **Put live**, sends the slide you are looking at to
the audience.

There is no mode to turn on and no key to remember. If the panel is open, it is there. If you don't
want it, close it like any other panel.

**A. Side by side (recommended)**

```
┌────────┬──────────────────────┬────────────────┬─────────┐
│ Decks  │ ● LIVE  Opening      │ Check          │ Up next │
│        │ ┌──────────────────┐ │ [Closing    ⌄]  │         │
│        │ │                  │ │ ┌────────────┐ │         │
│        │ │  what the        │ │ │ the slide  │ │         │
│        │ │  audience sees   │ │ │ you check  │ ├─────────┤
│        │ │                  │ │ └────────────┘ │ Deck    │
│        │ └──────────────────┘ │ Only you see   │ settings│
│        │ ◀ 03/06 ▶  ❄ KV Black│ [1][2][3][4]   │ Notes   │
│        ├──────────────────────┴────────────────┤ Audio   │
│        │ Slide strip (the show)                │         │
│        │ [1] [2] [3 LIVE] [4 NEXT] [5] [6]     │         │
└────────┴───────────────────────────────────────┴─────────┘
```

The show is always in view, at a useful size. You compare the two pictures side by side. The price:
Program gets narrower while Check is open.

**B. Two tabs**

```
┌────────┬───────────────────────────────────────┬─────────┐
│ Decks  │ Program   [Check]                     │ Up next │
│        │ [Closing remarks ⌄]         ┌───────┐ │         │
│        │      ┌──────────────────┐   │● LIVE │ │         │
│        │      │  the slide       │   └───────┘ │         │
│        │      │  you check       │             ├─────────┤
│        │      └──────────────────┘             │ Deck    │
│        │        [1] [2] [3] [4] [5]            │ settings│
│        │ ◀ 03/05 ▶                  [Put live] │ Notes   │
│        ├───────────────────────────────────────┤ Audio   │
│        │ Slide strip (the show)                │         │
└────────┴───────────────────────────────────────┴─────────┘
```

Check gets the whole width. The price: while Check is in front, the show is only a small picture in
the corner, and Black, KV and Freeze are behind the other tab.

The rules, in short:

- **Everything you use today keeps acting on the show:** keyboard, clicker, Slide strip, Decks, Up
  next, Black, KV, Off air.
- **Only what is inside the Check panel acts on Check:** its deck list, its slides, its Prev and Next.
- **Put live** is the only thing in the panel that reaches the audience. If Black is on, the button
  says so: "Put live, Black off".
- **No sound** ever comes from Check.
- **Freeze** stays, as a smaller button with the F key. It only holds the audience picture.

## Why it is called Check

Recommended name: **Check**. "Preview" already means something else in the app: Up next calls itself
Preview while the show is frozen.

Three places show a slide that is not the Program picture. Each has one job:

| | What it shows | Who decides what it shows | Can it put something live? |
|---|---|---|---|
| **Up next** | What the next press of Space or the clicker will show | The show, by itself | No. It only tells you |
| **Check** | Any slide of any deck in the event | You, by browsing | Yes, with Put live |
| **Prepare window** | One web page, to sign in or set it up | You, from that deck's menu | No |

## What was taken from Stagecast, and what was not

Stagecast 1.2.4 has a "Preview + Take" switch. With it on, the Preview picture is large, the live
picture is a small box in its corner, and each side has its own slide strip and its own Prev and
Next. TAKE puts Preview on air and moves the deck that was on air into Preview.

Taken: separate controls for each side, one explicit button to go live, and the clicker staying on
the live side.

Not taken: the switch (the panel is simply there or not), the large-Preview-small-Program proportion
(Program stays the main picture), and the swap on TAKE (Check stays where you left it).

---

Everything below is technical detail.

## 1. No mode

Check has no on/off state. A closed panel is off; an open panel is on. The following parts of the
earlier draft are gone because a separate place makes them unnecessary: the C key, key routing, the
notice, the Live panel moved above the check screen, the CHECK state in main, and its IPC channels.

## 2. State

The checked deck and slide are local state of the Check panel in the operator renderer:

```ts
type CheckPosition = { deckId: string; file: string } | null
```

- It is not part of `ProgramState`, is never sent over IPC and is not saved. Output windows (HDMI and
  the OMT/NDI renderer) render from `ProgramState`, so there is no path from a check position to an
  output.
- The position is held by slide file, not index, so a reorder does not move it.
- The logic is a pure reducer, `reduceCheck(position, action, decks)`, in a `.ts` file with node tests.
- **Put live is the only crossing.** It dispatches one new Program action through the existing
  `program:dispatch`: `take { deckId, file }`. It goes through `AppState.dispatch`, so the web ready
  gate and the engine gate apply.

One test proves the boundary: the panel's controller is created with a spy for `dispatch`; every
member of the check action union (typed so a new member without a sample is a compile error) is run
through it, and the spy must have no calls. A second test asserts that Put live makes exactly one
call, with `take`.

## 3. Placement and docking rules

Check is an ordinary dock panel: id `check`, title "Check", the standard tab header with Pop out and
Close, listed in the Layout dialog, draggable like Notes or Audio.

Its home is a new cell **inside the Program area, to the right of Program**. The Slide strip, when it
is under Program, spans both.

What the docking rules need, and nothing more:

| Rule today (F-043) | Change for Check |
|---|---|
| Seven panels, only Program locked (AC-043.1) | Eight. Check is not locked |
| Program is alone in its group, with no header (AC-043.2, .3) | **No change.** Check is its own group beside it (this is what layout B would break) |
| A layout is one of four templates, T1 to T4 (AC-043.23) | Each template may have one extra cell: Check, directly right of Program, same height. `fitsTemplate`, `zoneOf` and `build` count that cell as part of the Program area, not as the right column. No new template |
| Drops show only where the result is a template (AC-043.24) | One new valid drop: the Check panel on Program's right edge. Other panels dropped there behave as today. Nothing can be stacked into the Check cell as a tab |
| A new side column comes from the window edge or Program's edge (AC-043.24) | No change for other panels. For Check, Program's right edge means the Check cell; the window edge still makes a right column |
| An empty cell goes and its space is given back (AC-043.25) | **No change.** Closing Check gives its width back to Program |
| A closed panel reopens where it was (AC-043.27) | No change. First opening goes to the Check cell |
| Minimums: side 240, Program 480, cell 120 (AC-043.28) | Add: Check cell 260 px wide |
| Below 960 px the right column joins the left as tabs (AC-043.29) | While Check is in its cell, the threshold grows by 260 (to 1220). If left + Program + Check still do not fit (below 980), Check joins the left column as a tab too. Both return when there is room |
| Presets Default and Audio | **No change.** Neither contains Check. Saved layouts from before load unchanged |

When the Check cell opens it takes about 43% of the Program area, never leaving Program under 480 px.
In the Default layout at 1440×900 that is Program 490, Check 310. At 1920×1080 it is Program 730,
Check 550. At 1024×640 the right column has joined the left and it is Program 510, Check 270.

The operator can still drag Check into a side column, make it a tab there, or pop it out to another
window. Those need no new rules.

## 4. What the panel contains

Top to bottom:

1. A deck select listing the decks of the open event, in event order.
2. The checked slide, at the canvas ratio, with a blue outline and the line "Only you see this". Red
   and the accent stay with Program and the live marks.
3. A horizontal strip of the checked deck's slides. The checked slide is ringed blue. The slide that
   is on air carries the usual LIVE mark when it is in this deck.
4. Prev, position ("03 / 05"), Next, and Put live at the right end.

In a short panel the picture shrinks first, then the strip hides. The bottom row never hides.

## 5. Lifecycle

| Situation | What the panel shows |
|---|---|
| First opened | The deck on air at the slide on air; at STANDBY, the first deck with slides at slide 1 |
| The show moves on | No change. Check never follows the show by itself |
| Closed and reopened in the same session | Where it was |
| App restart | As first opened |
| Event has no decks | "No decks yet. Add files in the Decks panel." Put live disabled |
| Loading | The slide's thumbnail until the full picture is drawn |
| The slide cannot be drawn | "This slide can't be shown here." with Try again. No effect on the show: no HOLD, no fallback, no engine restart |
| Checked slide deleted | The nearest remaining slide of the deck |
| Checked deck deleted, or event switched | As first opened, within the open event |
| Off air | No change. Check works at STANDBY too |

## 6. Control

| Input | Acts on |
|---|---|
| Space, arrows, PageUp, PageDown, D, N, B, ".", K, F | The show, exactly as today, wherever focus is, including inside Check |
| Clicker, foreground or background | The show |
| Slide strip panel, Decks, Up next buttons, Program's transport | The show |
| Check's deck select, strip, Prev, Next | Check only |
| Check's Put live | The show |

Because keys always belong to the show, there is no "which panel has control" state to display. The
operator tells the two apart by place: blue outline and "Only you see this" in Check, tally and red or
accent marks on Program.

Implementation notes:

- Buttons in Check do not take focus on a mouse click (same pattern as the clicker chip, AC-042.8).
- Check's Prev and Next skip hidden slides and stop at the ends of the deck. They never cross into
  another deck and do not read auto advance.
- A keyboard-only operator reaches the controls with Tab and activates them with Enter. Space stays
  Next on the show. The open deck select owns its own keys while it is open, like other menus.

## 7. Put live

- Takes the checked slide on air with the current transition. Program, the Slide strip, Up next and
  the operator position follow it, so the next Space continues from that slide.
- Check stays on the same slide. While that slide is the one on air and visible, the button reads
  "On air" and is disabled, so a double click cannot take it twice.
- With Black on, the button reads **"Put live, Black off"**; with KV on, **"Put live, KV off"**; with
  Freeze on, **"Put live, unfreeze"**. One press does both. `take` clears `black`, `kv` and `frozen`.
- If the slide is already `shown` behind Black, KV or Freeze, the take counter does not change, so a
  video does not replay and an animation does not reset.
- A web page that is not Ready: the button is disabled and reads "Web page not ready". If a gate
  refuses the take anyway, nothing changes on air and the usual error notice shows.
- No confirmation and no keyboard shortcut.

## 8. Deck types, first version

The first version shows still pictures only. It starts no video decoder, no page capture and no
PowerPoint work, so it cannot slow or disturb the show.

| Deck type | In Check | Later, if wanted |
|---|---|---|
| PDF | The page, drawn by `PdfLayer` | Zoom |
| PowerPoint without animations | As its Vector or Still playback draws it | Zoom |
| PowerPoint with animations | The slide's picture, fully built, with "Animations don't play here." | Animations through a second copy, see below |
| Image | The image | Zoom |
| Video slide or file | The poster, with the duration | A muted player local to the panel |
| Web page | The deck's last snapshot, with "Snapshot. Use Prepare to work in the page." | A running view of a page that is not on air |

Check has no zoom in the first version. Program's zoom, the canvas and the OMT/NDI outputs are not
touched. The picture is drawn in the open event's canvas ratio, for display only.

### Animations through a second copy

Opening a second slide show of a temporary copy is probably possible (the bridge already holds one
session per deck, and PowerPoint allows several windowed shows). It is not proven safe for the show,
for two reasons found in the code:

- `native/ppt-bridge/Audio.cs` captures the sound of the whole PowerPoint process, so sound from the
  copy would reach the audience unless the copy is silenced first.
- The bridge runs commands from one queue, so opening the copy could delay a speaker's Next.

It is not part of this work. It needs its own test on Windows first. Until then the still picture is
the behavior.

## 9. Freeze

Freeze becomes an icon-only button (snowflake, accessible name "Freeze", tooltip "Freeze (F)"). The F
key, the FROZEN tally, hold, unfreeze and the web ready gate on unfreeze do not change. Looking ahead
while frozen (Up next titled Preview) also stays as it is. Check works the same whether the show is
frozen or not.

## 10. Features that change

New: **F-049 Check panel** in `docs/features/show-control.md`.

| Feature | Change |
|---|---|
| F-000 Never on screen | New AC: nothing shown in Check is on any output |
| F-001 Transport bar | Smaller Freeze (AC-001.2) |
| F-002 Tally and Program state | AC-002.11 wording: Check exists beside Program |
| F-004 Freeze | Button size only |
| F-043 Dockable layout | The rows in section 3 |

`PRODUCT.md` says "no separate Preview bus", in Positioning and in Non-goals. Both change to describe
the Check panel. `DESIGN.md` gains the Check panel.

## 11. Acceptance criteria

For F-049. Tags are `[none]` here; each PR replaces them with the check it adds.

- AC-049.1 Given any Program state, when any Check control except Put live is used, then no action is dispatched and `ProgramState` is unchanged. [none]
- AC-049.2 Given a fresh install or an existing layout, when the app starts, then the Check panel is closed; ticking Check in the Layout dialog opens it directly right of Program. [none]
- AC-049.3 Given a slide is on air, when Check is first opened, then it shows that deck at that slide. [none]
- AC-049.4 Given Check is open, when its Next or a slide in its strip is clicked, then the checked slide changes and the output frame and `take` do not. [none]
- AC-049.5 Given Check shows deck B while deck A is on air, when Space, ArrowRight or PageDown is pressed, then deck A advances and Check does not move. [none]
- AC-049.6 Given Check's Next was just clicked, when Space is pressed, then the show advances once and Check does not move. [none]
- AC-049.7 Given Bridgecast is in the background and a slide is on air, when a picked clicker key for Next is pressed, then the show advances and Check does not move. [none]
- AC-049.8 Given Check is open, when a deck is clicked in Decks or a slide in the Slide strip panel, then that slide is taken as today and Check does not move. [none]
- AC-049.9 Given Check shows a slide that is not on air, when Put live is clicked, then that slide is on the output, Program and the Slide strip show it as live and Check stays on it. [none]
- AC-049.10 Given the checked slide is on air and visible, then the button reads "On air" and is disabled. [none]
- AC-049.11 Given Black is on, then the button reads "Put live, Black off", and one click leaves Black off and the checked slide on the output. [none]
- AC-049.12 Given KV is on, then the button reads "Put live, KV off", and one click leaves KV off and the checked slide on the output. [none]
- AC-049.13 Given Freeze is on, then the button reads "Put live, unfreeze", and one click leaves Freeze off and the checked slide on the output. [none]
- AC-049.14 Given the checked web page is not Ready, then the button is disabled and reads "Web page not ready". [none]
- AC-049.15 Given an event without decks, then Check reads "No decks yet. Add files in the Decks panel." and Put live is disabled. [none]
- AC-049.16 Given the checked slide cannot be drawn, then Check reads "This slide can't be shown here." with Try again, and the output is unchanged. [none]
- AC-049.17 Given the checked deck is deleted or another event is opened, then Check shows a slide of a deck in the open event, or the empty text, and the output is unchanged by Check. [none]
- AC-049.18 Given a checked video slide, then Check shows its poster, creates no `<video>` element and plays no sound. [none]
- AC-049.19 Given a checked animated PowerPoint slide, then Check shows its picture with "Animations don't play here." and no command reaches the slide show engine. [none]
- AC-049.20 Given a checked web deck, then Check shows its snapshot and opens no capture of the page. [none]
- AC-049.21 Given OMT is running, when decks are browsed in Check, then the network frames keep showing the live slide. [none]
- AC-049.22 Given the Default layout at 1440×900 with Check open, then Program is at least 480 px wide and Check at least 260 px. [none]
- AC-049.23 Given a 1024×640 window with Check open, then the right column's panels are tabs in the left column and Program and Check are both visible. [none]
- AC-049.24 Given Check is closed, then Program has the same size as before Check was opened (±2 px). [none]

## 12. PRs, in order

Each PR leaves `main` releasable. The panel appears in the Layout dialog only in PR 3.

1. **Freeze smaller.** Icon-only button. F-001, F-004.
2. **Put live action.** `take { deckId, file }` in the reducer with its tests, including Black, KV,
   Freeze, the same-slide case and the web gate. No UI.
3. **Check panel.** The panel, its reducer and boundary test, the Check cell and the docking rule
   changes with their tests, still pictures for every deck type, Put live. F-049, F-043,
   `PRODUCT.md`, `DESIGN.md`, e2e.

Later, each on its own and only if the owner wants it: zoom in Check, muted video in Check, a running
view of web pages, and the PowerPoint animation test.
