# UI library migration: design

Date: 2026-12-03. Approved by the owner on the demo page "Library UI Bridgecast" (version 2). Demo sources, icon table, component mapping and references are in the `dock-layout` worktree, `.superpowers/ui-library/` (gitignored).

## Goal

Replace the hand-made controls of the operator window with components from the shadcn registry, so that behavior, keyboard support and look come from a maintained library.

## Decisions by the owner

- Shape, size, spacing, shadow and icons follow the library (style `vega`, icons `lucide`). `FilePpt` and `FilePdf` stay Phosphor, because lucide has no such marks.
- Colors stay Bridgecast's. Dark values do not change. The light accents are the approved ones (branch `light-accents`).
- Small changes in layout and content are fine, as shown in "Contoh gabungan".
- Animation uses libraries that fit shadcn: `tw-animate-css` for things that open and close, Motion for list, thumb and banner movement.

## Rules that do not change

- Never black, never desktop. Nothing from these libraries touches the Program output, `OutputView`, slides or slide transitions.
- LIVE, Off air, Black, Freeze and KV change at once, without animation. Other movement lasts 120 to 200 ms, has no bounce, never delays a click or a key, and stops with reduced motion (the system setting and the app's own).
- Off air is solid red and Delete is solid. Solid accent means LIVE or a primary action. A hold that is on (Freeze, KV, Black) is accent-soft fill, accent border and accent ink.
- The six status tags keep color, word and icon. Back/Next and Off air are 52 px high.
- Operator shortcuts (Space, arrows, F, B, K, N) never fire through an open overlay. After a mouse click on a segmented control or slider the arrows still change slides.
- A dialog, menu, popover, select or tooltip opens in the window of its trigger, also in a pop-out, and closes when that window closes.
- Every action and status in the operator window stays reachable without an extra click.
- CSP stays `script-src 'self'; style-src 'self' 'unsafe-inline'`.
- Test ids stay. E2E checks that select a CSS class or measure pixels change in the same commit as the component. A check is never weakened: it is rewritten for the new markup with the same meaning.

## What stays custom

Program, SlideLayers, PdfLayer, StreamLayer, Slide, Strip, the meters, the fader scale, the dockview layout, DropOverlay, AppTour spotlight, OffAirButton's inline confirm and EventTabs' overflow logic. They may use library buttons, badges and icons inside.

## Architecture

- Components live in `src/renderer/src/components/ui/` as source we own, added with the shadcn CLI and changed only in their variants. App components keep their names and props and use them inside, so `App.tsx` changes little.
- One CSS entry file sets the layer order `theme, base, legacy, components, utilities`. All of today's CSS (dockview, app, output, dock) goes into the `legacy` layer in today's order. Without this, unlayered old rules such as `button { ... }` beat every Tailwind utility. No Tailwind preflight.
- `@theme inline` maps the library's variables to the tokens in `tokens.css`. No second palette.
- Tailwind scans only the migrated files, so old class names do not create utilities by accident.
- Overlays get their window from one context (the body of the window their panel is in). It replaces `useAnchorBody`.

## Open point, decided by a test before the plan is written

shadcn ships the same look on two bases, Radix and Base UI. Some code in such libraries uses the global `document`, which is the main window even when the component is in a pop-out. Both bases run the same checks in a pop-out window. The one that passes more, with the least extra code, is used for the whole app. Overlays that fail on both keep today's behavior code with the library's look.

## Order

1. CSS foundation, no visible change.
2. Controls without overlays: button, badge, alert, progress, switch, kbd, icons.
3. Inputs: slider, toggle group, tabs, input, select.
4. Dialogs.
5. Menus, popovers, tooltips, notes.
6. Motion, removal of old code and CSS, `DESIGN.md`, full regression, field checks on Windows.

Each step leaves a working app and a green test run.
