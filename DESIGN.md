# DESIGN.md

Bridgecast UI v2 design system. Source: the approved canvas (claude-artifacts slug `fa5ddef6-1e9a-45f4-9ba4-3443b6b7257a`, approved 2026-12-07, version 1796653127-de19 or later). Built on Untitled UI React (free, MIT; React Aria primitives, Tailwind v4). Behaviour and terminology live in `PRODUCT.md`. Where this file and the older spec (`docs/superpowers/specs/2026-12-07-ui-v2-design.md`, "Design system" section) disagree, this file wins.

Rule: no colour, font, radius, shadow or icon outside this file. If the canvas does not answer a question, ask.

## Colour

Tokens are the Untitled UI semantic tokens (`--color-bg-*`, `--color-text-*`, `--color-fg-*`, `--color-border-*`). Gray = Tailwind neutral. Brand = Untitled orange. Dark theme is the `.dark` token set; there is no separate palette.

### Surface roles

| Role | Token | Light | Dark |
|---|---|---|---|
| Page (ground behind panels) | `--bc-page` = `bg-secondary_alt` | neutral-50 `#fafafa` | neutral-950 `#0a0a0a` |
| Card (panel body, dialog body) | `--bc-card` = `bg-primary_alt` | white `#ffffff` | neutral-900 `#171717` |
| Raised (popover, menu, dialog) | `--bc-raised` = `bg-primary_alt` | white | neutral-900 |
| Header bar | `bg-primary` | white | neutral-950 |
| Tab bar strip (`--bc-strip`) | light `bg-tertiary`, dark `--bc-page` | neutral-100 `#f5f5f5` | neutral-950 `#0a0a0a` |
| Overlay scrim | `bg-overlay` at 70% | neutral-950 | neutral-800 |

### Text, icon, border

| Token | Light | Dark |
|---|---|---|
| `text-primary` | neutral-900 | neutral-50 |
| `text-secondary` | neutral-700 | neutral-300 |
| `text-tertiary` | neutral-600 | neutral-400 |
| `text-quaternary`, `text-placeholder` | neutral-500 | neutral-400 |
| `text-brand-secondary` | brand-700 | neutral-300 |
| `text-error-primary` | red-600 | red-400 |
| `fg-primary` / `fg-secondary` / `fg-tertiary` / `fg-quaternary` | neutral-900 / 700 / 600 / 400 | white / neutral-300 / 400 / 600 |
| `border-primary` (buttons, inputs, selects, checkbox, radio, off toggle, button group; soft stock Untitled edge, owner 2026-12-11) | neutral-300 | neutral-700 |
| `border-control` (>= 3:1 vs panel and page: muted slider thumb) | neutral-500 | neutral-500 |
| `border-secondary` (dividers, tab bar line) | neutral-200 | neutral-800 |
| `border-secondary_alt` (panel and card ring) | `rgb(0 0 0 / 0.1)` | neutral-800 |
| `border-brand` / focus ring | brand-500 | brand-400 (ring: brand-500) |
| `border-error` | red-500 | red-400 |

### Brand scale (Untitled orange)

25 `#fefaf5`, 50 `#fef6ee`, 100 `#fdead7`, 200 `#f9dbaf`, 300 `#f7b27a`, 400 `#f38744`, 500 `#ef6820`, 600 `#e04f16`, 700 `#b93815`, 800 `#932f19`, 900 `#772917`, 950 `#511c10`.

- One rule for orange (owner, GitHub issue 254): a filled control that is on (switch, radio, checkbox, primary button) uses `bg-brand-solid`, as Untitled UI draws it. Lines, icons, text and markers of an active or selected thing use the accent.
- Default orange and `sand` remap `bg-brand-solid` to `brand-700` (hover `brand-800`) in both light and dark themes because white text on orange `brand-600` (`#e04f16`, 3.96:1) and sand `brand-600` (`#d97706`, 3.19:1) falls below the 4.5:1 AA text contrast requirement (`brand-700` gives 5.77:1 orange / 5.02:1 sand). The `violet`, `blue`, and `rose` presets use `brand-600` (hover `brand-700`) in both themes, all >= 4.5:1 against white.
- Accent presets (Settings > Appearance) recolour this brand scale: default orange `#e04f16`, then `#7c3aed`, `#2563eb`, `#e11d48`, `#f59e0b`, and Custom (picker with hue bar and hex field, live preview; hover and tint shades are derived from the picked colour, rule to be fixed in the build phase).
- The logo dot is always `#f26f1c` (`SIGNAL`) and never follows the accent.
- Off air, destructive confirms and errors use the error scale: `bg-error-solid` red-600, hover red-700. Never the accent.
- Status colours (not accent): success green, warning yellow, error red, NEXT/PREVIEW/FROZEN blue. Scales are Tailwind green, yellow, red, blue (50 to 950).

### Contrast

Text >= 4.5:1. Icons and the focus ring >= 3:1 (other control edges use the soft `border-primary`). Every state, both themes, every accent preset (unit test holds the pairs). Custom accent: the picker shows the ratio against white and warns below 3:1 (warning informs, does not block).

### Focus line

One rule (`:focus-visible` in `tokens.css`): 1.5 px solid `--color-focus-ring` on the control's own edge, in place of its border, never outside it, so nothing moves (owner, 2026-12-31). Destructive controls use `--color-focus-ring-error`; an invalid field keeps its error colour. Filled controls (primary and destructive button, ticked or mixed checkbox, selected radio, switch that is on, colour dot, slide thumbnail) also keep 1 px of `--color-bg-primary` inside the line (`.focus-gap`). Link buttons and slider or fader thumbs carry it outside. An event tab has one line round the whole tab (radius 8, 36 px high). `.focus-line` draws it for a hidden or inner control; no component writes its own outline. A focused deck row or dock tab is drawn above the panel card's 1 px edge, and a state bar or ring steps in past the line.

## Type

- Font: Geist (bundled, weights 400 / 500 / 600 / 700), fallback `"Segoe UI Variable Text", "Segoe UI", system-ui, sans-serif`, set once as `--font-sans` in `styles/untitled-theme.css`. No monospace anywhere (guard test); keys (`Kbd`) use the same font with `tabular-nums`.
- Body is 14/21. Numbers that change use `font-variant-numeric: tabular-nums` (set on the root).
- Scale (size/line): display lg 48/60, md 36/44 (-0.72 px tracking), sm 30/38, xs 24/32; text xl 20/30, lg 18/28, md 16/24, sm 14/20, xs 12/18.
- In the console: panel titles and controls are text sm (14/20) 500/600; badges sm, meta lines, hints and footers are text xs (12/18). Dock tab labels: text sm. Event name in the header: text md semibold. Dialog title: text md semibold. Never under 12 px.

## Spacing

Base unit 4 px. Steps in use: 4 / 8 / 12 / 16 / 20 / 24 / 32 / 40 / 48 / 64. Console: header 52 px high, 16 px side padding, 8 px gap between dock groups and from the window edge (Rounded). Panel inset 16 px (12 px compact). Control gaps 4 / 8.

## Radius

4 (`radius-sm`: keys, dock header buttons, segmented thumb), 6 (`radius-md`: small badges), 8 (`radius-lg`: buttons, inputs, slides, zoom controls), 12 (`radius-xl`: dock groups, cards, popovers), 16 (`radius-2xl`: dialogs), 9999 (badges, toggles, swatches). Dock tabs are square.

## Shadows (Untitled)

- `xs` `0 1px 2px rgb(0 0 0/.05)`: cards, buttons.
- `sm` `0 1px 3px rgb(0 0 0/.1), 0 1px 2px -1px rgb(0 0 0/.1)`: selected segmented item.
- `md` `0 4px 6px -1px rgb(0 0 0/.1), 0 2px 4px -2px rgb(0 0 0/.06)`.
- `lg` `0 12px 16px -4px rgb(0 0 0/.08), 0 4px 6px -2px rgb(0 0 0/.03), 0 2px 2px -1px rgb(0 0 0/.04)`: popovers, menus.
- `xl` `0 20px 24px -4px rgb(0 0 0/.08), 0 8px 8px -4px rgb(0 0 0/.03), 0 3px 3px -1.5px rgb(0 0 0/.04)`: modal panel.
- `2xl` `0 24px 48px -12px rgb(0 0 0/.18), 0 4px 4px -2px rgb(0 0 0/.04)`: overlays.
- `3xl` `0 32px 64px -12px rgb(0 0 0/.14), 0 5px 5px -2.5px rgb(0 0 0/.04)`.
- `skeuomorphic` (primary and secondary buttons): `inset 0 0 0 1px rgb(0 0 0/.18), inset 0 -2px 0 rgb(0 0 0/.05)`.

Elevation ladder: Page (no shadow) < Card (ring + xs) < Raised (ring + lg) < Overlay (ring + 2xl). The ring is `inset 0 0 0 1px border-secondary_alt`.

## Status badges

One shape: Untitled `pill-color` badge (`BadgeWithDot` for `LIVE`, `Badge` for `STANDBY`, `BadgeWithIcon` for all other states), icon (`@untitledui/icons`, 12 px sm / 14 px md) or filled dot plus word, uppercase for state words. Sizes: sm (12/18, padding 2 8, used in dense rows and the header) and md (14/20). Colours use the `utility` tokens (50 background, 200 border, 700 text, 500 icon/dot; inverted steps in dark). Live state uses the filled `Dot` shape, not an icon weight change.

| Badge | Colour | Icon / Dot |
|---|---|---|
| LIVE | brand | Filled `Dot` (`BadgeWithDot`) |
| NEXT | blue | `ArrowRight` |
| PREVIEW | blue | `Eye` |
| FROZEN | blue | `Snowflake01` |
| BLACK | gray | `EyeOff` |
| KV | gray | `Image01` |
| STANDBY | gray | none |
| Ready | success (green) | `Check` |
| Loading, Importing | gray | `Loading02` (spin) |
| HOLD | warning (yellow scale; the spec text said orange) | `AlertTriangle` |
| Error | error (red) | `AlertTriangle` |

There is no solid LIVE pill in the console or the Components page; LIVE is the brand pill-color badge.

## Consistency

- One component, one look. Reuse it as it is; do not restyle it for one feature or one mode.
- A selected or active thing is marked in the accent; a filled control that is on is `bg-brand-solid` (the rule for orange under Colour). One exception: in the Decks panel the
  accent marks the deck on air; the previewed deck row or card is neutral (`bg-tertiary`, neutral
  bar or ring) with the PREVIEW chip.
- Second exception (owner, 2026-12-23): the segmented switch (`Segmented`: Live / Preview,
  Transition, Fit) is neutral, the "raised key": a sunken track (`bg-tertiary` light, `bg-primary`
  dark) and the chosen segment on `bg-primary` / `bg-quaternary` with a 1 px soft edge
  (`neutral-400` light, `neutral-600` dark; `neutral-500` under the pointer), `shadow-xs` and
  semibold text. Hover never has the edge: hover and on must never look the same.
  Disabled has no key at all.
- A different meaning is shown by a chip (a status badge), never by recolouring a control.
- Persistent alerts reuse the one shared alert, `ui-v2/patterns/alert.tsx`. Do not add another.
- Picture outlines have one meaning each. Solid accent: the audience sees this now. Dashed blue
  (`utility-blue-500`, as Next): not on air, including the previewed slide. A previewed slide that
  is also on air takes the solid accent. Buttons, switches and tabs follow the rule for orange (the segmented switch above excepted).

## Density

- Standard at window width >= 1280 px; compact below (window 800 to 1279; the minimum window is 800 x 640).
- Compact: components one size down, panel inset 12 px, dock tab bar 32 px (36 px standard), text never under 12 px.
- A popover open across the 1280 px boundary switches density without clipping or scrolling.

## Panel style

User setting in Settings > Appearance: Rounded (default) or Square.

- Rounded: each dock group is a card on the page ground, 12 px radius, 1 px ring `border-secondary_alt`, 8 px gap between groups and 8 px inset from the window edge.
- Square: groups edge to edge, radius 0, no gaps or inset, 1 px `border-secondary` lines on the right and bottom of each group only.
- Panels are flat in both: lists and strips fill the panel edge to edge, content keeps the panel inset. No cards inside panels.

## Dock group anatomy

- One group = tab bar + content, wrapped by one continuous 1 px outline (drawn as an overlay on top, so it covers the tab bar strip too).
- Tab bar: 36 px (32 compact), strip one step darker than the body (`--bc-strip`), 1 px `border-secondary` line along its bottom.
- Tabs: text sm (14 px), 500, 8 px side padding, inactive `text-tertiary`, dividers `border-secondary`. Active tab = body colour, 600, `text-primary`, 2 px accent line along its bottom. Hover on an inactive tab: `text-secondary`. No close button on a tab.
- Header buttons at the far right act on the chosen tab: Pop out (Dock back in a pop-out) and Close, 32 px square, 16 px icon, radius 4. The Program group has none. Panels are added from the Layout chip.
- While a panel is dragged, every place that takes the drop is outlined (1 px `border-primary`, radius 8); the one under the pointer is tinted 12% `bg-brand-solid` with a 2 px `border-brand` line.

## Layout zones

- Header (52 px): lockup (mark + wordmark), separator, Home icon button (pressed when Home is the current view), event tabs (Untitled underline tabs, up to 8: no surface, the header's bottom line is their line, orange under the selected one; in the place of the × the on-air tab has one mark, a dot or the state icon, and cannot be closed; names up to 160 px, and when they do not fit the output chips lose their word, then Canvas its number, before the row scrolls with its overflow menu; below 1024 px a native select with the on-air event beside it, and the lockup shows the mark without the wordmark), New button. The update chip is icon-only below 1440 px. Right: quiet chips with icon + label + state word in standard density (an on chip shows only its green dot; the word stays in the accessible name); icon-only with tooltip in compact. Clicker and Layout stay icon-only. Off air is destructive primary and disabled when nothing is on air; Settings is an icon button. Home uses the same header, including the Layout chip.
- Dockview stays the engine. Program centre (locked). Left and right columns hold at most two groups each (top, bottom), tabs allowed inside a group. One bottom group (the timeline: Slide strip).
- Timeline position A (under Program, default) or B (full width), chosen in the Layout dialog or by dragging. The Slide strip runs vertical when its panel is taller than wide.
- Refused drops: window top edge, a fourth column, a third group in a column, a second bottom group, above Program; in full-width mode the window left and right edges.
- Default layout: A, Decks left; Info over Deck settings, Notes, Audio (tabs) on the right. Presets: Default, Audio (mixer on the right). Drawn widths at 1440: left 288, right 280.
- Layout dialog (from the Layout chip): layout Select, Save as, Manage, live preview, Timeline radio, panel checkboxes, Reset, Cancel / Done; changes apply live, Cancel restores.
- Program: title row, monitor (the framed screen is the monitor: its live / frozen / black / KV outline sits flush on the picture edge, canvas ratio, no black strip above, below or at the sides; a slide that does not match the canvas keeps its bars inside the screen, because that is the output), meta line, transport in one row (Next is the icon-only primary; sound group collapses into a popover when it does not fit on that row), zoom controls at the right end of the meta line, never over the picture (joined secondary xs buttons in the button-group look: Zoom out, level, Zoom in, Reset, and pan arrows while zoomed; mini-map top-left of the monitor when zoomed). Meta line and transport sit at the bottom of the panel; the monitor is centred in the spare height above them, never in a black box, and a short window shrinks the monitor (width follows height) before it hides the transport.
- Decks panel: list view A (compact rows, 64x36 thumbnail, default) or grid view C (user option, view switch in the toolbar); Key visual (KV) block with a "..." trigger menu (Replace image, Show on air with `K`, Remove image in red); toolbar buttons are small. Live row = accent wash plus 3 px accent bar at the left (grid card: 2 px accent ring). Grid cards are at least 240 px wide; in a dock under 260 px they drop the preview.
- Canvas popover: Use default, Full HD 1920x1080, 2K QHD 2560x1440, 4K UHD 3840x2160, HD 1280x720, Match HDMI display, Custom; per-event override toggle.
- Notes tab: eyebrow "Slide N", empty state "No notes for this slide" / "Speaker notes from the deck show here."; follows the preview slide while frozen.

## Panel sizes

A panel answers to its own size (container queries, or the Decks panel's `ResizeObserver`), never to the window's, so it looks the same docked and popped out. The sizes below are where a panel is still comfortable. They are not limits: dockview's docking minimums (240 px wide, Program 480 px, a cell with the Slide strip 140 px high) and the pop-out minimum (240 x 160) stay the only hard stops, and below the comfortable size a panel scrolls or drops secondary items. Cap the width of content that would stretch, never the width of the panel.

| Panel | Comfortable from | Wide | Tall or narrow | Short |
|---|---|---|---|---|
| Program | 480 x 320 | monitor grows with the panel | monitor centred in the spare height | monitor shrinks before the transport |
| Decks | 240 x 260 | from 640 px: Key visual in a column beside the list | Key visual below the list, picture at most 320 px wide; rows drop the thumbnail at 260 px and under | Key visual becomes one row |
| Slide strip | 240 x 140 (also its hard minimum when docked) | one row, thumbnails at most 320 px; from 400 px high they wrap into rows of 240 px; no footer row: deck name and count sit in the tab row | one column when taller than wide | thumbnails stay at least 128 px wide, so number and chip fit; then the panel scrolls |
| Info | 240 x 260 | stacked, content at most 560 px, centred; from 680 px wide and under 340 px high: picture left at the full height, name, hint and deck buttons right | deck buttons stack under 320 px | preview shrinks, then the panel scrolls |
| Deck settings | 240 x 240 | controls fill the panel | labels and hints wrap | scrolls |
| Notes | 240 x 160 | text at most 640 px | text wraps | scrolls |
| Audio | 240 x 300 | channels in one row | channels scroll sideways | faders shorten, then the panel scrolls; Mute is never cut off |

Labels, one style per role:

- Panel title: the dock tab. Not repeated inside the panel, also not in an eyebrow ("Notes for ...", "Settings for ...").
- Section label (heads a block inside a panel: Key visual, Preview): text xs, 600, `text-tertiary`.
- Eyebrow (names what the panel is showing: the deck in Deck settings, "Slide 3" in Notes): the same style as a section label.
- Form labels (Transition, Display mode) are Untitled labels: text sm, 500, `text-secondary`.

## Icons

`@untitledui/icons` free set only (line, 24 px grid, stroke 2) across all UI v2 code, imported through `src/renderer/src/components/icons/`; no second icon pack. Sizes by role (`ICON_SIZE`): 20 px in standard buttons, 16 px in xs buttons, dock header buttons, menu rows and dense rows, 12 px in sm badges, 14 px in md badges, 24 px in the icon gallery. Live state uses a filled shape or badge, never an icon weight change. When the free Untitled set has no suitable match, add a custom SVG in Untitled style (`viewBox 0 0 24 24`, `fill none`, `stroke currentColor`, `strokeWidth 2`, round caps and joins; API: `size` default 24, `color`, `className`, `aria-hidden`) in `src/renderer/src/components/icons/custom/`, one file per icon, re-exported from `components/icons/`, shown in the icon gallery next to its nearest Untitled neighbour at 16 / 20 / 24 px light and dark, and approved by the owner. Phosphor (`@phosphor-icons/react`) and `lucide-react` are banned in UI v2 code (guard test); legacy files outside UI v2 keep Phosphor until Phase 6 cleanup. Icon-only controls carry an `aria-label` and a tooltip.

## Motion

- Enter 120 to 200 ms, ease-out (`MOTION_MS`, `EASE`). Exit faster than enter, or instant.
- Opacity plus a 4 to 8 px slide or a 0.96 to 1 scale. No bounce, no spring, no animated blur.
- Reduce motion (OS or app setting): no movement. `animate-in` / `animate-out` are switched off globally in `styles/main.css`.
- No animation delays focus, a key or a show command. Escape closes at once.
- Never animate Program, the monitor, output windows, network or HDMI output, video playback or an on-air slide change (Cut / Fade is its own contract).
- Where: popovers and menus fade and scale in; dialogs fade the scrim and scale the box; the Black toast and banners enter and fade out; slide thumbnails and the dock panel body fade in; the Layout preview fades a changed slot.
- CSS and `tw-animate-css` first; `motion` only through `components/ui/motion.tsx`.

## Do not

- **No arbitrary Tailwind values** (such as `p-[13px]`, `text-[15px]`, `rounded-[10px]`) — use the Untitled spacing, type, and radius tokens (guard test).
- **No gradients or non-token shadows** (`bg-gradient-*`, `bg-linear-*`, `linear-gradient(...)`, `shadow-[...]`) — use flat semantic surfaces and the Untitled shadow scale (guard test).
- **No cards inside panels** — panels are flat; lists and strips fill the panel edge to edge and content keeps the panel inset.
- **No extra explanatory text** — keep labels terse; do not add filler subtitles, helper paragraphs, or redundant descriptions.
- **No icons on every label** — use icons where they carry quick recognition or action affordance, not as decoration beside every heading or form label.
- **No radius above the token** — stay within the defined radius scale (`radius-sm` 4, `radius-md` 6, `radius-lg` 8, `radius-xl` 12, `radius-2xl` 16, pill 9999).

## Approved exceptions to verbatim CLI files

- `src/renderer/src/components/ui-v2/base/toggle/toggle.tsx` — changed only the off-state track edge to a 1 px `border-primary` ring (owner, 2026-12-11, soft like the other controls; replaces the 3:1 `border-control` ring of 2026-12-09).

## Components

Each row: Untitled source, canvas page, board file. Pages: 1 Wireframes, 2 Foundations, 3 Components, 4 Home (option B), Console (console page). Components boards: `Components-Light.dc.html` and `Components-Dark.dc.html`.

| Component | Canvas page | Board file |
|---|---|---|
| Colour scales, semantic tokens, elevation, type, spacing, radius, shadows, icons, brand and logo | 2 Foundations | `Main.dc.html` |
| Button (xs to xl, primary, secondary, tertiary, destructive, link, icon-only, key hint) | 3 Components | `Components-Light`, `Components-Dark` |
| Button group | 3 Components | same |
| Toggle (sm, md) | 3 Components | same |
| Checkbox | 3 Components | same |
| Radio group, radio card | 3 Components | same |
| Slider (floating value tip) | 3 Components | same |
| Input (number with unit, search with shortcut chip), Label, Hint | 3 Components | same |
| Select | 3 Components | same |
| Dropdown menu | 3 Components | same |
| Tabs (button-brand, button-border, underline) | 3 Components | same |
| Badge, status badges | 3 Components | same |
| Tooltip | 3 Components | same |
| Toast | 3 Components | same |
| Modal | 3 Components | same |
| Progress bar | 3 Components | same |
| Featured icon | 3 Components | same |
| Empty state, card | 3 Components | same |
| Program zoom toolbar | 3 Components | same; in context `Program-Zoom.dc.html` |
| Dock tab bar (dockview, styled in `styles/dock.css`) | 3 Components | same; states `Dock-Tabs.dc.html` |
| Console live (light, dark, Square, Square dark) | Console | `Console-Live`, `Console-Live-Dark`, `Console-Live-Square`, `Console-Live-Square-Dark` |
| Console states: empty, frozen + Audio tab, Notes tab, Decks grid | Console | `Console-Empty`, `Console-Frozen-Audio`, `Console-Notes`, `Console-Live-DecksGrid` |
| Console layouts: B (full-width timeline), side strip | Console | `Console-B-VerticalStrip`, `Console-SideStrip` |
| Console at 1280 and 1024 (density) | Console | `Console-1280`, `Console-1024` |
| Layout dialog | 1 Wireframes, Console | `Wire-Layout-Dialog`, `Console-Overlays` |
| HDMI popover, deck menu | Console | `Console-HDMI-Popover` |
| OMT, NDI, Sound, Canvas popovers | Console | `Header-Popovers` |
| Key visual menu | Console | `Console-KV-Menu` |
| Decks list and grid | Console | `Decks-Variations`, `Decks-Variations-Dark` |
| Notes states | Console | `Notes-States` |
| Settings dialog, custom accent picker | Console | `Settings`, `Settings-CustomAccent` |
| Home B: on air, nothing on air, first run | 4 Home (option B) | `Home-B-OnAir`, `Home-B-Standby`, `Home-B-FirstRun` |
| Onboarding dialog (4 steps) | 4 Home | `Onboarding-Step1`, `Onboarding-Steps` |
| Wireframes (console A and B, Home) | 1 Wireframes | `Wire-Console-A`, `Wire-Console-B`, `Wire-Home` |
