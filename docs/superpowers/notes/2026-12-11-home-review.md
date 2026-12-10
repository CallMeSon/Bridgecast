# Home screen interface review (2026-12-11)

## Scope and coverage

Home (`src/renderer/src/components/Home.tsx` and what it renders: hero, Getting started, Events toolbar, cards, list rows, card menu, empty states) plus the app header as seen from Home. Stack: React, Tailwind 4, Untitled UI on react-aria-components. Conventions read: `AGENTS.md`, `DESIGN.md` (not applied to `button-group` / `filter-bar`, per owner), `PRODUCT.md` not re-read. Window minimum is 1024x640 (`src/main/index.ts:1942`). Excluded: Settings, dialogs, header popovers.

Source review plus one owner screenshot (dark, old tab switch). The app was not run.

| Domain | Evidence inspected | Result |
| --- | --- | --- |
| Accessibility | `Home.tsx`, `deck-thumbnail.tsx`, `input.tsx`, `dropdown.tsx`, `app.css` focus rules, dark tokens | 6 findings (1, 2, 3, 4, 5, 12) |
| Layout | `Home.tsx` structure and widths, `.home` CSS, screenshot | 2 findings (6, 7) |
| Writing | `Home.tsx`, `tutorial.ts`, `home.ts`, header labels | 4 findings (8, 9, 13, 14) |
| Typography | `Home.tsx` headings and truncation | covered by 1 and 10 |
| Colors | `untitled-theme.css` dark tokens, computed pairs | 1 finding (2) |
| UI | `deck-thumbnail.tsx`, card and hero surfaces | 1 finding (15) |
| Motion | Home transitions, `main.css:19` reduce-motion rule | Clear (source only) |

Loading state: finding 11. Narrow widths: findings 7 and 10.

## Findings

| # | Severity | Domain | Location | Before | After | Why |
| --- | --- | --- | --- | --- | --- | --- |
| 1 | HIGH | typography | `Home.tsx:279`, `:321`, `:323`; `GettingStarted.tsx` ("Next:" line) | Event name, sub line and next step use `truncate` with no `title` or tooltip | Add `title={ev.name}` (and the same for the others) | Truncated value has no way to the full text; similar event names become indistinguishable |
| 2 | HIGH | colors | `ui-v2/base/input/input.tsx` (`placeholder:text-placeholder`), used at `Home.tsx:496` | `#737373` on `#0a0a0a`, 4.17:1 (computed from tokens) | Point dark `--color-text-placeholder` at `--color-neutral-400` | Below 4.5:1 (WCAG 1.4.3); the placeholder is the only visible description of the search field |
| 3 | MEDIUM | accessibility | `Home.tsx:473` | Filter menu marks the choice with a `Check` icon only; trigger carries `aria-pressed` on a menu button | `selectionMode="single"` + `selectedKeys`; drop `aria-pressed` | Screen readers cannot tell which filter is on (4.1.2). Goes away if `filter-bar` replaces it |
| 4 | MEDIUM | accessibility | `Home.tsx:131` | Single-key `N` and `/` shortcuts, no way to turn off or remap | A Settings switch, or require a modifier; add `aria-keyshortcuts` and hide the "N" chip from the name | 2.1.4 Character Key Shortcuts; the button is also announced "New event N" |
| 5 | MEDIUM | accessibility | `Home.tsx:515` | Search and filter results change silently | A `role="status"` region, rendered always, with the result count or empty message | 4.1.3 Status Messages |
| 6 | MEDIUM | layout | `Home.tsx:390`, `:189` | "Open console" and "New event" are both filled primary (visible in screenshot) | Make "New event" `secondary` when the resume card shows | One primary action per view |
| 7 | MEDIUM | layout | `Home.tsx:358`, `:389` | `h1` with a long unbroken event name has no wrapping rule | Add `break-words` (parent already has `min-w-0`) | Name can overflow the card |
| 8 | MEDIUM | writing | `Home.tsx:524-532` | Filtered empty result says "No events here."; search message ignores tab and filter | Name the active filter: "No events with web pages." | Operator cannot tell why the list is empty |
| 9 | MEDIUM | writing | `Home.tsx:403` | "Open another…" only focuses the search field | "Find an event" | Verb and ellipsis promise a picker |
| 10 | MEDIUM | layout | `Home.tsx:433`; `GettingStarted.tsx` compact row | First-run guide is fixed `w-85 shrink-0`; compact row is one non-wrapping line | Let the hero and row wrap | At 200% zoom (about 512 CSS px) the text column is squeezed (not verified in the app) |
| 11 | MEDIUM | writing | `App.tsx:146`, `Home.tsx` hero branch | `events` starts as `[]`, so Home shows "Create your first event" until the library loads | Hold the hero and list until the first `listEvents` resolves | No loading state; the screen states something false (flash not verified in the app) |
| 12 | LOW | accessibility | `App.tsx:1606`, `Home.tsx:348` | `<main>` is hidden on Home and Home is a `<section>`; focus does not move there | Render Home as `<main>`, or give it a focusable heading | No main landmark on this view |
| 13 | LOW | writing | `Home.tsx:564` | Footer omits `/` | "N, / and Esc work on this page." | Hint is incomplete |
| 14 | LOW | writing | `EventTabs.tsx` ("New"), `Home.tsx:189` ("New event") | Same action, two labels | "New event" in both | One vocabulary |
| 15 | LOW | ui | `deck-thumbnail.tsx` | Inset ring on the wrapper sits under the image | Put a 1px inset outline on the `img` | Dark slides lose their edge |

## Verification

- Placeholder contrast computed from `untitled-theme.css` tokens: 4.17:1.
- Not verified: keyboard walk, screen reader, rendered focus rings, light theme, 200% zoom, motion in the running app.

## Verdict

Findings 1 to 11 (all HIGH and MEDIUM) are fixed in PR #69 at the owner's request; not verified in the running app. Findings 12 to 15 (LOW) are open. Locations above refer to the code before the fixes.
