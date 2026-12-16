# Check mode

Date: 2026-12-16. Status: draft for owner approval. Issue: #103 (owner decisions are in the issue and
its comments). Feature reference: Stagecast, ideas only.

## Open questions

1. **A clicker that sends arrow keys, while Bridgecast has focus.** Bridgecast takes clicker keys only
   in the background (F-040). In the foreground a clicker's Right arrow is the same key press as the
   keyboard's Right arrow, so during Check it moves the check and the speaker's slide does not change.
   PageDown/PageUp clickers are not affected.
   **Recommendation:** accept it for v1. It fails in the safe direction (nothing new on screen), and
   the notice and the Live panel's Next are right there. Put one line in the field checklist: try the
   real clicker with Check on.
2. **Put live while Black or KV is on.** Should it also turn Black or KV off?
   **Recommendation:** yes. The button says "Put live"; a press that leaves the audience on black
   would not do what it says. While one of them is on, the button reads "Put live, Black off" (or
   "KV off"), so it is not a surprise.
3. **A keyboard shortcut for Put live.** **Recommendation:** none in v1. It is the one new action that
   changes the audience picture from inside Check, and a stray key must not fire it. Keyboard users
   reach the button with Tab and press Enter.

## In plain English

Today, to look ahead you press Freeze, and the audience picture stands still. With Check you look
ahead and the show keeps running.

Press **Check** (or C). The big screen becomes yours: browse any slide of any deck in the event. The
audience sees none of it. What the audience sees moves into a **LIVE** panel above the big screen,
still running, with its own Prev and Next.

```
┌─ Program ──────────────────────────────────────────────┐
│ ┌──────────┐  ● LIVE   Keynote Budi            12 / 30 │
│ │  live    │  [◀] [▶]                                 │  what the audience sees
│ │  picture │  ┌──┐┌──┐┏━━┓┌──┐┌──┐                    │  (clicker moves this)
│ └──────────┘  │10││11│┃12┃│13││14│                    │
│               └──┘└──┘┗━━┛└──┘└──┘                    │
├────────────────────────────────────────────────────────┤
│ 👁 CHECK   Closing deck                                │
│ ┌────────────────────────────────────────────────────┐ │
│ │                                                    │ │
│ │              the slide you are checking            │ │  only you see this
│ │              (keyboard moves this)                 │ │
│ │                                                    │ │
│ └────────────────────────────────────────────────────┘ │
│  Check is on. The audience still sees Keynote Budi,    │
│  slide 12.                        [Turn off check  C]  │
│ [◀]  04 / 09  [▶]  [Check] [❄] [KV] [Black] [Put live] │
└────────────────────────────────────────────────────────┘
```

The rules, in short:

- **Your keyboard moves the check.** Space, arrows, D, N, clicks on slides and decks.
- **The speaker's clicker moves the show.** So do PageUp, PageDown and the Live panel's Prev and Next.
- **Black, KV and Off air always act on the show.**
- **Put live** puts the slide you are checking on air and turns Check off.
- **Turn Check off** any other way and nothing changes for the audience.
- **Freeze** stays as a smaller button. It only holds the audience picture. You can use both at once.
- **No sound** ever comes from the slide you are checking.
- A PowerPoint deck with animations is checked as still pictures at first. Checking it with
  animations looks possible, but it could disturb the live show, so it needs a test on a real
  Windows PC first (section 8).

---

Everything below is technical detail.

## 1. State

The check position is not part of `ProgramState`. It is a second, separate state owned by main:

```ts
// src/shared/check.ts
type CheckState = null | {          // null = Check is off
  deckId: string
  index: number
  zoom: Zoom
}

type CheckAction =
  | { type: 'on' } | { type: 'off' }
  | { type: 'next' } | { type: 'prev' }
  | { type: 'goto'; index: number }
  | { type: 'selectDeck'; deckId: string }
  | { type: 'nextDeck' } | { type: 'prevDeck' }
  | { type: 'nextSection' } | { type: 'prevSection' } | { type: 'selectSection'; sectionId: string }
  | { type: 'zoomIn' } | { type: 'zoomOut' } | { type: 'zoomReset' }
  | { type: 'zoomPan'; dx: number; dy: number }
  | { type: 'zoomTo'; cx: number; cy: number }
  | { type: 'zoomSet'; scale: number; cx: number; cy: number }
```

- `reduceCheck(check, action, program, decks, sections): CheckState` is pure. It takes `program` as
  `Readonly<ProgramState>` and can only return a `CheckState`. Navigation reuses `reduce` from
  `program.ts` on a scratch state and keeps only `deckId` and `index` of the result, so hidden-slide
  skipping, sections and auto advance behave the same and are not written twice.
- `CheckSession` in main holds the value. It gets a getter for the program state and **no
  `dispatch`**. It subscribes to `AppState.onChange` to end or repair the check (section 5).
- IPC: `check:dispatch` (invoke) and `check:state` (broadcast), both for the `operator` role only.
  Output windows (`hdmi`, `omt`) never receive check state and are refused as senders.
- **Put live is not a `CheckAction`.** It is its own channel, `check:putLive`, the only code path from
  the check to the show. It dispatches one new Program action, `take { deckId, index }`, through
  `AppState.dispatch`, so the web ready gate and the engine gate apply.
- Check is not saved. It is off after an app restart.

`take { deckId, index }` clears `frozen`, `black` and `kv` (open question 2) and then does what
`moveTo` does today. If the target is already `shown` (same deck and slide), the take counter does not
change, so a video does not replay and an animation does not reset. If a gate refuses the take, Check
stays on and the usual error notice shows ("Web page not ready").

### The proof

One test, `src/main/check-session.test.ts`:

```ts
// A new member of CheckAction without a sample here is a compile error.
const samples: { [T in CheckAction['type']]: Extract<CheckAction, { type: T }> } = { ... }

for each program fixture: live slide, frozen, Black, KV, live web page, web HOLD,
                          media deck playing, native PowerPoint mid-animation
  for each sample, from check off and from check on
    const before = app.state
    session.dispatch(sample)
    expect(app.state).toBe(before)             // same object: no output can have been told anything
    expect(programListeners).not.toHaveBeenCalled()
    expect(forwardKey).not.toHaveBeenCalled()  // no arrow key to the live web page
    expect(engine.commands).toEqual([])        // no command to the live slide show
```

Outputs render only from `ProgramState` broadcasts, the live engine session and the live web page.
The test asserts all three are untouched, for every action.

## 2. Inputs

"Check" = moves or changes only what the operator sees. "Show" = acts on the live show, exactly as
today. Keys with Bridgecast focused, unless the row says otherwise. Existing guards stay: nothing
fires while typing, with Ctrl/Alt/Meta, on key repeat, with a dialog open, on Home or during the tour.

| Input | Check off | Check on |
|---|---|---|
| Space | Show: Next | Check: Next |
| Right, Down | Show: Next | Check: Next |
| Left, Up | Show: Prev | Check: Prev |
| PageDown | Show: Next | **Show: Next** |
| PageUp | Show: Prev | **Show: Prev** |
| `.` | Show: Black | **Show: Black** |
| B | Show: Black | **Show: Black** |
| K | Show: KV | **Show: KV** |
| F | Show: Freeze | **Show: Freeze** |
| C | Turn Check on (needs a slide on air) | Turn Check off |
| D / Shift+D | Show: next / previous deck | Check: next / previous deck |
| N / Shift+N | Show: next / previous section | Check: next / previous section |
| Esc | as today | as today (does not end Check) |
| Click a slide in Slide strip | Show | Check |
| Click a slide in the Live panel's strip | not shown | Check: jump to that slide of the live deck |
| Click a deck or section in Decks | Show | Check |
| Deck and section buttons in Up next | Show | Check |
| Main Prev / Next buttons | Show | Check |
| Live panel Prev / Next buttons | not shown | **Show** |
| Check button | Turn Check on | Turn Check off |
| Notice "Turn off check" | not shown | Turn Check off |
| Put live | not shown | **Show**: take the checked slide, Check off |
| Freeze / KV / Black buttons, Black's Undo | Show | **Show** |
| KV menu "Show on air" | Show | Show |
| Off air (header, Home) | Show | **Show**, and Check ends |
| Resume web, Resume PowerPoint | Show | Show |
| Mute, Monitor, deck volume, mixer | Show | Show |
| Zoom buttons, Ctrl+wheel, drag on the main screen | Show zoom | Check zoom |
| Media bar (play, pause, seek, loop) | Show | Check: controls the muted local player (section 6) |
| Interact | Show | Hidden. Turning Check on stops a running Interact |
| Alt+Arrow on a deck or thumbnail | Reorder | Reorder (unchanged) |

Clicker keys:

| Clicker key | Clicker feature on, Bridgecast in the background | Clicker feature on, Bridgecast focused | Clicker feature off, Bridgecast focused |
|---|---|---|---|
| PageDown / PageUp (picked) | Show | Show | Show |
| Right, Down, Left, Up (picked) | **Show** | Check (open question 1) | Check |
| B, `.` (if picked) | Show: Black | Show: Black | Show: Black |
| F5, Esc (if picked) | Show: Black | nothing (as today) | nothing (as today) |

With the feature off and Bridgecast in the background, no key reaches Bridgecast. A picked key taken
in the background goes from `GlobalClicker` to `AppState.dispatch` in main and never passes the
renderer's key routing, so it acts on the show with no new code. A key that is not picked is not
taken and does nothing in the background.

Implementation: one pure function beside `keyToAction`, `routeKey(e, checkOn)`, returns
`{ to: 'show' | 'check', action }`. It is table-tested against the two tables above.

Buttons in the Live panel and Put live do not take focus on a mouse click (same pattern as the
clicker chip, AC-042.8). Otherwise the Space after a click on the Live Next would press it again and
move the show.

Show-side Next and Prev while Check is on:

- Live slide: steps the show as today, including animation steps and auto advance.
- Live web page: one arrow key to the page, as today.
- **Frozen and Check on:** refused. The Live panel's Prev and Next are disabled. Today Next while
  frozen moves a hidden preview position; while Check is on, the check is the only way to look ahead.
- **Frozen and Check off:** unchanged (today's behavior, F-004).

## 3. Screen

### Main screen

While Check is on the Program column is, top to bottom: Live panel, a title row with a blue `CHECK`
badge (`Eye` icon, the PREVIEW style from `DESIGN.md`) and the checked deck's name, the check screen,
the notice, the status row, the transport row. No red on anything that belongs to the check: red
stays a tally colour.

### Live panel

Visible only while Check is on. One band across the top of the Program column:

- Left: the live picture at the canvas ratio. It is what `outputSource(state)` draws, so it shows the
  held frame when frozen, black under Black, the KV under KV, and the live zoom.
- Right, line 1: tally badge (LIVE / FROZEN / BLACK / KV, plus HOLD), live deck name, `12 / 30`. A web
  page has no slide count. With Check and Freeze both on, the badge says FROZEN.
- Right, line 2: Prev and Next, size `xs`.
- Right, line 3: a small strip of the live deck's slides, live slide ringed and scrolled into view.
- A live media deck shows its position and duration as text. Its play/pause controls return when
  Check is off.

The live picture must be the **same mounted `SlideLayers` element** as the normal monitor, moved by
layout and not remounted. With no output running, this element is the one that plays the show's sound
and feeds the web ready gate; a remount would cut the sound and re-open the capture.

### Size and narrow widths

The Program dock stays locked, keeps `MIN.program` (480 px) and gets no new panel or template. The
Live panel is a row inside the existing `program` panel, so saved layouts and the four templates do
not change.

| Program panel | Live picture height | Live panel shows |
|---|---|---|
| 720 px wide or more | 22% of the panel height, between 120 and 180 px | everything |
| 480 to 719 px wide | 96 px | everything except the strip |
| Under 640 px tall (any width) | 96 px | everything except the strip |

As today, a short window shrinks the check screen before it hides the transport row. The Live panel
does not collapse: what is on air stays visible.

### Other panels

- **Up next** keeps its normal job: what Next takes on the show.
- **Slide strip** shows the checked deck, with the checked slide ringed blue. The live slide keeps its
  live mark when it is in that deck.
- **Decks** highlights the checked deck in blue and keeps the live mark on the live deck.
- **Notes** and **Deck settings** follow the checked slide and deck. Editing a setting is an edit, not
  a check action: changing Fit on the deck that is on air changes the air, as today.

### Transport row

`[◀] 04 / 09 [▶]  [Check C] [❄] [KV K] [Black B] [Put live] … sound`

- Check takes the place and size Freeze has now, with a `C` key hint. Disabled while nothing is on air.
- Freeze becomes an icon-only button (snowflake, accessible name "Freeze", tooltip "Freeze (F)"),
  pressed state as today.
- Put live appears only while Check is on, as the last button of the group.
- At 480 px the row must still fit without sideways scroll (AC-001.6). Put live may drop to an icon
  with a tooltip there; the sound group already collapses into a popover.

## 4. Freeze

What changes in F-004:

- The button gets smaller and icon-only. F, the FROZEN tally, hold, unfreeze and the web ready gate on
  unfreeze do not change.
- Looking ahead with Freeze on and Check off keeps working as today (Preview in Up next).

Check and Freeze can be on together, in either order:

- Freezing while Check is on holds the audience picture. The Live panel shows the held picture and
  FROZEN. The check does not move.
- Unfreezing while Check is on leaves Check on.
- Turning Check off while frozen leaves Freeze on.
- Put live while frozen unfreezes and takes.

## 5. Notice and edge cases

The notice has the look of the Black notice and sits in the same place. Unlike that toast it does not
time out: it stays as long as Check is on. If both show, they stack.

Text: "Check is on. The audience still sees {deck}, slide {n}." with the button "Turn off check" and a
`C` hint. The second sentence follows the air: "The audience sees black.", "The audience sees the key
visual.", "The audience still sees the web page." It is `role="status"`.

| Event while Check is on | Result |
|---|---|
| Turn off (C, Check button, notice) | Main screen returns to the live picture. `ProgramState` unchanged. |
| Put live, accepted | Checked slide on air. Check off. |
| Put live, refused by a gate | Nothing changes on air. Check stays on. Error notice names the problem. |
| Put live on the slide that is already live | No new take. Check off. |
| Off air | STANDBY, as today. Check ends. |
| Live deck removed, or the live slide deleted | Output does what it does today. Nothing is on air, so Check ends. |
| Checked deck removed, not the live one | Check moves to the live slide. Check stays on. |
| Checked slide deleted | Check index is clamped inside the deck. |
| Slides reordered | Check follows the same slide file. |
| Event switch | Output unchanged, as today. Check stays on and moves to the new event's operator position. If that event has no slides, Check ends. |
| Home opened | Check stays on; console keys pause as today; the clicker path is unaffected. |
| Operator window reloads | Check state is in main, so it comes back on. |

When Check turns on it starts at the live slide. If the live slide belongs to another event than the
open one, it starts at the open event's operator position.

## 6. Deck types while checked

| Deck type | Picture | Sound | Interaction | Loading |
|---|---|---|---|---|
| PDF | Vector page through `PdfLayer` | none | zoom and pan | The slide's PNG until the page is drawn; stays on the PNG if it cannot be drawn |
| Static PPT | Same as today's Vector or Still playback | none | zoom and pan | The slide's PNG |
| Animated PPT (live deck or another) | v1: still picture of the slide, fully built, with the line "Animations don't play in Check." v2: section 8 | none | zoom and pan | The slide's PNG |
| Video slide or video file | A separate muted `<video>` of the same file, starts paused on the poster | none: the element is muted and never connected to `OutputAudio` | Play, pause, seek and loop on a local player. No `media*` action is sent, so the live clock does not move, also when the checked video is the live one | Poster until the first frame; poster plus "This video can't be previewed." on error |
| Web page, **not on air** | Capture of that deck's own page | none: a page that is not on air is already muted | Click, scroll, type and Next/Prev go to the page, through the path the Prepare window uses. Changes to the page are still there when it is taken. D leaves the deck. Esc gives the keys back | Snapshot until the first frame; snapshot plus the existing page status text while loading or failed. This capture never opens the ready gate (same rule as Prepare, AC-031.20) |
| Web page, **on air** | A view of the same page, running | the show's sound only, from the Live panel | **None.** There is one page, so a click here would reach the audience. Text: "This page is on air. Turn Check off to use Interact." Main refuses check input for the on-air deck id | Same as the live picture, including HOLD |
| Image | The image | none | zoom and pan | Previous picture until decoded |

A failure in the check screen is never a failure of the show: it never starts HOLD, never dispatches
`nativeFallback` and never restarts an engine or a helper.

## 7. Zoom, canvas, OMT and NDI

- **Zoom.** `CheckState.zoom` belongs to the check, with the same limits (1x to 4x). It resets when
  the checked slide changes and when Check turns on. `ProgramState.zoom` is not touched. The Live
  panel shows the live zoom and has no zoom controls. Put live takes the slide at 1x, like any take.
- **Canvas.** The check screen is drawn with the open event's resolved canvas
  (`resolveCanvas(event.canvas, machine)`), for display only. `ProgramState.canvas`, output windows
  and web page sizes do not change because of a check. Put live changes the canvas only as any take
  of that deck does today.
- **OMT and NDI.** No change at all. Both senders are fed by the offscreen renderer, which draws
  `ProgramState`. Check state is never sent to it. Same picture and same sound as the HDMI output,
  with Check on or off.

## 8. Animated PowerPoint through a second copy

Question: can the bridge open a second slide show of a temporary copy, so the live deck can be checked
with its animations?

**Probably yes for opening it. Not proven safe for the live show.**

What the code says:

- `Bridge.cs` already holds a dictionary of sessions, one per `deckId`, and `SlideShowManager` keeps
  two open today (live deck plus the next native deck). Two windowed shows of two different files in
  one PowerPoint are normal operation.
- `Open` closes an existing session with the same `deckId`. A check show therefore needs its own
  session key (`check:<uuid>`) and its own file (a copy in a temp folder, deleted afterwards).

What the object model says:

- `Presentations.Open` on another path gives another `Presentation`, each has its own
  `SlideShowSettings.Run()`, and `Application.SlideShowWindows` is a collection. This matches what
  Stagecast reports.
- PowerPoint is one process with one UI thread. A second show is not a second PowerPoint.

What could hurt the live show, and needs a real test on Windows with PowerPoint:

| # | Risk | Pass when |
|---|---|---|
| T1 | **Sound.** `Audio.cs` captures the whole PowerPoint process, so media or a transition sound in the copy would go to the audience. The copy must be silenced (media muted, sound effects removed) before `Run()` | A copy with auto-play video and audio, a click sound and a transition sound puts nothing on the pipe, OMT, NDI or the default device |
| T2 | **A delayed Next.** The bridge runs commands from one queue, one at a time, and opening a deck can take seconds. A speaker's click could wait behind the check | Live Next stays within 150 ms of its time without a check show, also while the copy opens (100 MB deck), steps and closes. Opening probably has to happen when the deck goes live, not when Check is pressed |
| T3 | **A shared hang.** If the copy hangs PowerPoint, the live show falls back to still images | 30 minutes of checking a heavy deck (Morph, video) with no fallback on the live show |
| T4 | **Window order and focus.** `Run()` activates its window | The check window never appears on any display or output and the operator keeps the keyboard, over 50 opens |
| T5 | **Frame rate.** Two shows animate in one process | No visible stutter on the live output while the copy plays a Morph |
| T6 | **The operator's own PowerPoint.** The bridge may be attached to it | Their files, windows and settings are unchanged after a check show closes |

**Fallback, and the v1 behavior:** the checked slide is its still picture, fully built, with the line
"Animations don't play in Check." This needs no bridge work, is what macOS and Linux keep, and is what
Windows keeps if any of T1 to T4 fails.

## 9. Features that change

New: **F-049 Check mode** in `docs/features/show-control.md`.

| Feature | Change |
|---|---|
| F-000 Never on screen | New AC: nothing of the check is on any output |
| F-001 Transport bar | Check button, smaller Freeze, Put live (AC-001.2) |
| F-002 Tally and Program state | CHECK badge; tally shows in the Live panel; AC-002.11 wording |
| F-003 Next and Prev | Routing while Check is on |
| F-004 Freeze | Smaller button; refused show-side Next while frozen and checking |
| F-005 Black | "." and B stay on the show |
| F-007, F-008 Deck and section jumps | D and N move the check while Check is on |
| F-010 Off air | Ends Check |
| F-011 Up next and Slide strip | Strip and its roles follow the check |
| F-021 Program zoom and pan | Separate zoom while checking |
| F-029 Video | Muted local player in Check |
| F-031, F-032, F-033 Web decks, HOLD, Interact | Check capture and input rules; Interact off while checking |
| F-035 Events | Event switch while checking |
| F-040 Clicker | Taken keys stay on the show |

`PRODUCT.md`: "Freeze as a preview, a key visual hold image, no separate Preview bus" and the
non-goal "a separate Preview bus" change to describe Check, and the Keys line gains C. `DESIGN.md`
gains the CHECK badge and the Live panel.

## 10. Acceptance criteria

For F-049. Tags are `[none]` here; each PR replaces them with the check it adds.

- AC-049.1 Given any Program state, when any `CheckAction` is dispatched, then `ProgramState` is the same object as before, no key reaches the live web page and no command reaches the live slide show. [none]
- AC-049.2 Given a slide is on air, when C or the Check button is pressed, then the tally on the output does not change and the main screen shows the live slide under a CHECK badge, with the Live panel above it. [none]
- AC-049.3 Given STANDBY, then the Check button is disabled and C does nothing. [none]
- AC-049.4 Given Check is on, when Space or Right is pressed, then the checked slide advances and the output frame and `take` are unchanged. [none]
- AC-049.5 Given Check is on, when PageDown is pressed, then the live slide advances and the checked slide is unchanged. [none]
- AC-049.6 Given Check is on and Bridgecast is in the background, when a picked clicker key for Next is pressed, then the live slide advances and the checked slide is unchanged. [none]
- AC-049.7 Given Check is on, when a thumbnail or a deck row is clicked, or D or N is pressed, then only the check moves. [none]
- AC-049.8 Given Check is on, when B, ".", K or F is pressed, then it acts on the output as with Check off, and Check stays on. [none]
- AC-049.9 Given Check is on, when the Live panel's Next is clicked and Space is pressed right after, then the live slide advanced exactly once and the check advanced once. [none]
- AC-049.10 Given Check is on, then the notice reads "Check is on. The audience still sees {deck}, slide {n}." with "Turn off check", and is still there after 10 s. [none]
- AC-049.11 Given Check is on, when it is turned off by C, the Check button or the notice, then the main screen shows the live picture and `ProgramState` is unchanged. [none]
- AC-049.12 Given Check is on, when Put live is pressed, then the checked deck and slide are on the output and Check is off. [none]
- AC-049.13 Given Check is on Black or KV, when Put live is pressed, then Black and KV are off and the checked slide is on the output. [none]
- AC-049.14 Given the checked slide is the live slide, when Put live is pressed, then `take` is unchanged and Check is off. [none]
- AC-049.15 Given the checked web page is not Ready, when Put live is pressed, then the output is unchanged, Check stays on and the error names the problem. [none]
- AC-049.16 Given Check is on, when Off air is confirmed, then the output is at STANDBY and Check is off. [none]
- AC-049.17 Given Check is on, when the live deck is removed, then Check is off. [none]
- AC-049.18 Given Check is on another deck, when that deck is removed, then Check stays on at the live slide. [none]
- AC-049.19 Given Check is on, when another event tab is opened, then the output is unchanged and the check is at that event's operator position; if the event has no slides, Check is off. [none]
- AC-049.20 Given Check and Freeze are on, then the Live panel shows the held picture with FROZEN and its Prev and Next are disabled. [none]
- AC-049.21 Given Check and Freeze are on, when Check is turned off, then Freeze stays on; when Freeze is turned off, then Check stays on. [none]
- AC-049.22 Given a video is checked and played, then its element is muted, no `media*` action is dispatched and the output's sound is unchanged. [none]
- AC-049.23 Given the web page on air is checked, when the operator clicks or types on the check screen, then the page receives nothing. [none]
- AC-049.24 Given a web page that is not on air is checked, when the operator clicks on the check screen, then that page receives the click and the output is unchanged. [none]
- AC-049.25 Given only the check capture of a web page has delivered a frame, then that page is still not Ready. [none]
- AC-049.26 Given an animated PowerPoint deck is checked, then the check screen shows the slide's image with "Animations don't play in Check." and the live slide show keeps its step. [none]
- AC-049.27 Given Check is on and zoomed to 2x, then the HDMI output's zoom is unchanged. [none]
- AC-049.28 Given Check is on another deck or event, then the output's canvas size is unchanged. [none]
- AC-049.29 Given OMT is running, when a check browses decks, then the network frames keep showing the live slide. [none]
- AC-049.30 Given no output is running and a live video with sound plays in the operator window, when Check is turned on and off, then the sound continues without a restart. [none]
- AC-049.31 Given the Program panel is 480 px wide, then the Live panel shows picture, tally, deck name, slide number, Prev and Next without a strip, and the transport row has no sideways scroll. [none]

## 11. PRs, in order

Each PR leaves `main` releasable. The Check button appears only in PR 3, when everything behind it is
safe.

1. **State and proof.** `shared/check.ts`, `CheckSession`, IPC channels, the `take` action, the
   every-action test. No UI.
2. **Freeze smaller, key routing.** Icon-only Freeze and `routeKey` with its table test (Check is
   always off, so behavior is unchanged). F-001, F-004 docs.
3. **Check mode for still slides.** Check button and C, Live panel, check screen for image, PDF,
   static PPT and animated PPT as stills, notice, Put live, edge cases, zoom, strip and Decks roles.
   Video and web decks show their poster or snapshot. F-049, `PRODUCT.md`, `DESIGN.md`, e2e.
4. **Video in Check.** Muted local player (AC-049.22).
5. **Web pages in Check.** Capture, input for pages not on air, refusal for the page on air
   (AC-049.23 to .25).
6. **Spike, Windows only.** Run T1 to T6 and write the results into section 8. No product code.
7. **Animated PowerPoint in Check.** Only if T1 to T4 pass. Otherwise it is closed and the stills
   stay.

PRs 4, 5 and 6 are independent of each other. The issue planned one PR for Check mode: PRs 1 to 3 are
that PR cut into reviewable parts, and 4 to 7 add what can ship later.
