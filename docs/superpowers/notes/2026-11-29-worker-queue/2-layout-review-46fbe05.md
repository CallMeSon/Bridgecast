# Review of 46fbe05 (header and Home layout fixes)

**Verdict: merge after fixes** (findings 1 and 2).

## Findings, most severe first

1. **Medium. `src/renderer/src/styles/app.css:4117` (`.hero.compact`): the hero collides with the content below.**
   `.hero` keeps `margin-bottom: -24px`, which cancels the 24px `.hwrap` gap. The compact variant cuts the bottom padding from 32px to 4px, so only 4px remains between the lockup box and the next block (measured at 1024, 1366 and 1920 wide). The descender of "Bridgecast" nearly touches the search field (`home-1366.png`). It also applies on tall windows, where no compaction is needed.
   Fix: add `margin-bottom: 0` to `.hero.compact`, then confirm the first card name is still on screen at 1366x768. If it is not, limit the rule with a `max-height` media query.

2. **Medium. `DESIGN.md:242` and `DESIGN.md:361` are now wrong.**
   Line 361 specifies a 224px hero "with or without events" (dated 2026-11-06, matching the .pen). The commit replaces that when events exist. Line 242 does not mention the icon-only New and Canvas chips below 1280px, and says the canvas size is shown in mono. Below 1280px the size is now visible only in the tooltip.
   Fix: have the user confirm the hero change and the hidden canvas size, then update DESIGN.md.

3. **Low. `app.css` `.otab { max-width: 260px }`: names are cut while there is room.**
   "Opening Keynote: The Future of Regional Trade" shows an ellipsis with 290px free at 1920 and 51px free at 1279. This misses "ellipsis only when out of room". It is still better than the old 210px cap.
   Fix: raise or drop the cap and let flex shrinking decide, keeping `min-width: 112px`.

4. **Low (not covered by this commit). 1280px is now the tightest width.**
   With three events, tabs measure 260/184/112px and show in full or nearly so at 1279. At 1280 all three shrink to 112px, the overflow button appears, and after a resize from 1279 the selected tab is clipped to "An" (`header-1280-dark.png`). 1280x720 is a common laptop size. The clipping happens because the scroll-into-view effect does not run on resize.
   Fix: raise the compact breakpoint to `max-width: 1365px` or so, and call scroll-into-view from the `ResizeObserver` in `EventTabs.tsx:77`. A breakpoint change also affects the e2e expectations and DESIGN.md.

5. **Low. `Header.tsx:46`: the brand has no accessible name below 1280px.**
   The word is `display: none` and the mark is `aria-hidden`. A `title` on a plain span is not a reliable name, so the commit's "accessible Brand title" claim is weak.
   Fix: visually hide `.brand-word` instead of removing it.

6. **Nit. `EventTabs.tsx:75`: extra re-scrolls.**
   The `airState` dependency re-runs scroll-into-view on every Freeze, Black or KV toggle, which can undo the operator's manual tab scroll.
   Fix: depend on `airState === 'idle'` instead.

7. **Nit. `ClickerChip.tsx:23`: tooltip punctuation.**
   This is the only em dash found in a `title` or `label` line of the renderer `.tsx` files. Use `Clicker. <title>` or `Clicker: <title>`.

Pre-existing, noted only: below 1280px the Clicker "ready" and "Keys free" states share one icon and differ by ink colour alone.

## Checked and fine
- No colour or token changes; the dark palette is untouched.
- Icon-only New, Clicker, Sound and Canvas chips are 32px, have accessible names and tooltips, are reached by Tab and show a focus outline.
- No horizontal header overflow at 1024, 1279, 1280 or 1920 in dark and light.
- Removing the `.grow` spacer in favour of `margin-right: auto` works.
- No e2e or test file changed in `CallMeSon/dev...46fbe05`, so no test was weakened. No test was added for the new icon-only chips or the hero spacing either.

## Test results
- `npm run typecheck`: passed.
- `npm run test:e2e:layout`: 323 ok, 0 FAIL (matches the claim).
- `npm test` and lint were not run (not requested).

## Screenshots
All in `C:\Users\PC\AppData\Local\Temp\claude\8a0faf58ebc3f514\d4744485-6142-4393-bd1e-6bc0a635d277\scratchpad\shots\`:
- `C:\Users\PC\AppData\Local\Temp\claude\8a0faf58ebc3f514\d4744485-6142-4393-bd1e-6bc0a635d277\scratchpad\shots\header-1024-dark.png`
- `C:\Users\PC\AppData\Local\Temp\claude\8a0faf58ebc3f514\d4744485-6142-4393-bd1e-6bc0a635d277\scratchpad\shots\header-1280-dark.png`
- `C:\Users\PC\AppData\Local\Temp\claude\8a0faf58ebc3f514\d4744485-6142-4393-bd1e-6bc0a635d277\scratchpad\shots\header-1920-dark.png`
- `C:\Users\PC\AppData\Local\Temp\claude\8a0faf58ebc3f514\d4744485-6142-4393-bd1e-6bc0a635d277\scratchpad\shots\header-1024-light.png`
- `C:\Users\PC\AppData\Local\Temp\claude\8a0faf58ebc3f514\d4744485-6142-4393-bd1e-6bc0a635d277\scratchpad\shots\header-1280-light.png`
- `C:\Users\PC\AppData\Local\Temp\claude\8a0faf58ebc3f514\d4744485-6142-4393-bd1e-6bc0a635d277\scratchpad\shots\header-1920-light.png`
- `C:\Users\PC\AppData\Local\Temp\claude\8a0faf58ebc3f514\d4744485-6142-4393-bd1e-6bc0a635d277\scratchpad\shots\home-1366.png`
