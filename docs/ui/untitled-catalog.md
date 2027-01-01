# Untitled UI React Component Catalog

Source of truth for every free Untitled UI React component (`@untitledui` / `https://github.com/untitleduico/react`, MIT) available to Bridgecast UI v2.

## How to use this catalog

1. **Check before building anything.** Look up the component here before creating any file in `src/renderer/src/components/ui-v2/`.
2. **Add only via the CLI:** `npx untitledui@latest add <name>` into `src/renderer/src/components/ui-v2/`. Never hand-port or copy from other branches.
3. **No look edits.** After adding a component, allowed edits are switching icons to `src/renderer/src/components/icons` and wiring Bridgecast theme tokens. Do not edit class strings or visual styling. Add behaviour and state through props or wrapper components outside the CLI file. Any look change requires owner approval and must be listed under "Design changes" in the PR.
4. **Free components only.** Untitled UI PRO components (such as Toast/Notification) are never copied; compose them from free parts and theme tokens instead.

## Status legend

- `in repo (hand-ported, replaced in 2.1)` — first-pass hand-ported file currently in `src/renderer/src/components/ui-v2/`; will be replaced via CLI in Phase 2.1 / 2.2.
- `available` — free component not yet added; run the listed `npx untitledui@latest add <name>` command when needed.
- `not used` — free component not needed in Bridgecast (reason listed).

## Base components

| Component | Group | Status | Bridgecast use |
|---|---|---|---|
| `avatar` | base | `in repo` (`src/renderer/src/components/ui-v2/base/avatar/avatar.tsx`) | Avatar in Select triggers/items and Dropdown rows (CLI dependency) |
| `badges` | base | `in repo` (`src/renderer/src/components/ui-v2/base/badges/badges.tsx`, `badge-types.ts`; wrapper `status-badge.tsx`, `badge-status.ts`) | Status badges (`LIVE`, `NEXT`, `PREVIEW`, `FROZEN`, `BLACK`, `KV`, `STANDBY`, `Ready`, `Loading`, `HOLD`, `Error`) and metadata pills |
| `badge-groups` | base | `not used` — marketing announcement pills; Bridgecast uses single status badges | — |
| `button` | base | `in repo` (`src/renderer/src/components/ui-v2/base/buttons/button.tsx`; wrapper `button-with-tooltip.tsx`) | Transport controls, header Off air, dialog Save/Cancel, toolbar buttons |
| `button-utility` | base | `available` (`npx untitledui@latest add button-utility`) | Compact icon-only utility buttons (dock tab bar `+` / `...`, toolbar icons) |
| `app-store-buttons` | base | `not used` — mobile app store download badges; desktop Electron app | — |
| `social-button` | base | `not used` — OAuth social login buttons; no social auth | — |
| `play-button-icon` | base | `not used` — marketing video play overlay; transport uses `button` + `@untitledui/icons` | — |
| `button-group` | base | `in repo` (`src/renderer/src/components/ui-v2/base/button-group/button-group.tsx`) | Segmented controls (display mode Fit/Fill/Stretch, Decks list/grid switch, gallery toggles) |
| `checkbox` | base | `in repo` (`src/renderer/src/components/ui-v2/base/checkbox/checkbox.tsx`) | Layout dialog panel visibility checkboxes, Settings options |
| `dropdown` | base | `in repo` (`src/renderer/src/components/ui-v2/base/dropdown/dropdown.tsx`) | Deck context menu, Key Visual `...` menu, Add deck menu, dock group options, header popovers |
| `dropdown-*` presets (`dropdown-account-*`, `dropdown-avatar`, `dropdown-button-*`, `dropdown-context-menu-*`, `dropdown-icon-*`, `dropdown-integration`, `dropdown-search-*`) | base | `not used` — pre-wired SaaS account/search templates; Bridgecast composes menus directly on `dropdown` | — |
| `file-upload-trigger` | base | `available` (`npx untitledui@latest add file-upload-trigger`) | File picker trigger for deck import and Key Visual image replacement |
| `form` | base | `available` (`npx untitledui@latest add form`) | Form validation wrapper for Settings, New event, and Add web page dialogs |
| `hook-form` | base | `not used` — depends on `react-hook-form`, which is not an approved dependency | — |
| `input` | base | `in repo` (`src/renderer/src/components/ui-v2/base/input/input.tsx`, `label.tsx`, `hint-text.tsx`, `input-number.tsx`; search composed in `ui-v2/search-input.tsx`) | Event name, web deck URL, custom canvas dimensions, custom accent hex, deck search |
| `pin-input` | base | `not used` — OTP / verification code input; no auth flows | — |
| `progress-indicators` | base | `in repo` (`src/renderer/src/components/ui-v2/base/progress-indicators/progress-indicators.tsx`) | Deck import progress and app update download progress |
| `progress-circles` | base | `in repo` (`src/renderer/src/components/ui-v2/base/progress-indicators/progress-circles.tsx`) | Circular and half-circle progress indicators |
| `simple-circle` | base | `not used` — minimal circular progress ring; Bridgecast uses linear progress bars | — |
| `radio-buttons` | base | `in repo` (`src/renderer/src/components/ui-v2/base/radio-buttons/radio-buttons.tsx`) | Canvas resolution radio group, Layout dialog Timeline A/B radio, Settings > Appearance panel style |
| `select` | base | `in repo` (`src/renderer/src/components/ui-v2/base/select/select.tsx`, `select-item.tsx`, `select-shared.tsx`, `popover.tsx`, `select-footer.tsx`, `combobox.tsx`) | Layout preset selector, HDMI/audio device pickers, deck playback mode |
| `select-native` | base | `in repo` (`src/renderer/src/components/ui-v2/base/select/select-native.tsx`) | Event select in the header below 1024 px |
| `select-shared` | base | `in repo` (`src/renderer/src/components/ui-v2/base/select/select-shared.tsx`) | Shared primitives pulled in by `select` and `combobox` |
| `combobox` | base | `available` (`npx untitledui@latest add combobox`) | Searchable select if long device or deck lists need type-to-filter |
| `tag-select` | base | `not used` — multi-tag token picker; Bridgecast has no tag taxonomy | — |
| `slider` | base | `in repo` (`src/renderer/src/components/ui-v2/base/slider/slider.tsx`; vertical fader wrapper `ui-v2/fader.tsx`) | Master and deck volume faders (Audio mixer, Deck sound popover), Program zoom slider |
| `tags` | base | `not used` — removable tag chips; Bridgecast uses `badges` for status | — |
| `textarea` | base | `available` (`npx untitledui@latest add textarea`) | Multi-line text input if speaker notes or event description editing is added |
| `toggle` | base | `in repo` (`src/renderer/src/components/ui-v2/base/toggle/toggle.tsx`; owner-approved off-state edge update, 2026-12-09) | Settings switches (OMT/NDI enable, per-event canvas override, clicker, Chrome backend) |
| `tooltip` | base | `in repo` (`src/renderer/src/components/ui-v2/base/tooltip/tooltip.tsx`) | Icon-only control tooltips and keyboard shortcut hints |

## Application components

| Component | Group | Status | Bridgecast use |
|---|---|---|---|
| `header-navigation` (`app-navigation`) | application | `not used` — multi-link SaaS top nav; Bridgecast header is a 52 px operator toolbar composed from `button`, `badges`, and popovers | — |
| `sidebar-navigation-base` / `sidebar-simple` / `sidebar-dual-tier` / `sidebar-section-dividers` / `sidebar-sections-subheadings` / `sidebar-slim` (`app-navigation`) | application | `not used` — SaaS sidebar navigation; Bridgecast uses Dockview panels | — |
| `carousel-base` (`carousel`) | application | `not used` — marketing/media carousel; slide navigation uses the Slide strip panel | — |
| `charts-base` (`charts`) | application | `not used` — depends on `recharts` (not approved) and console has no analytics charts | — |
| `date-picker` / `date-picker-calendar` / `date-range-picker` / `range-calendar` / `range-preset` (`date-picker`) | application | `not used` — calendar date pickers; events have no date-range filtering | — |
| `empty-state` | application | `in repo` (`src/renderer/src/components/ui-v2/application/empty-state/empty-state.tsx`) | Empty Decks panel, empty Notes tab ("No notes for this slide"), Home first-run state |
| `file-upload-base` (`file-upload`) | application | `available` (`npx untitledui@latest add file-upload-base`) | Key Visual drop/upload block and deck drag-and-drop import zone |
| `loading-indicator` | application | `available` (`npx untitledui@latest add loading-indicator`) | Deck import and web-deck loading spinner |
| `modal` (`modals`) | application | `in repo` (`src/renderer/src/components/ui-v2/application/modals/modal.tsx`) | Settings dialog, Layout dialog, New event, Add web page, Off air confirm, Onboarding dialog |
| `pagination` / `pagination-dot` / `pagination-line` | application | `not used` — paged list navigation; decks and slide strips scroll continuously | — |
| `slideout-menu` (`slideout-menus`) | application | `not used` — slide-over drawer; Bridgecast uses `modal` dialogs and Dockview panels | — |
| `table` | application | `not used` — multi-column SaaS data table; Decks panel uses compact list A / grid C rows | — |
| `tabs` | application | `in repo` (`src/renderer/src/components/ui-v2/application/tabs/tabs.tsx`) | Settings dialog sections (Appearance, Clicker, Sound, Import, About) and panel view tabs |

## Foundations components

| Component | Group | Status | Bridgecast use |
|---|---|---|---|
| `featured-icon` | foundations | `in repo` (`src/renderer/src/components/ui-v2/foundations/featured-icon/featured-icon.tsx`) | Empty state emblems, Off air confirm header, Onboarding step icons |
| `dot-icon` | foundations | `in repo` (`src/renderer/src/components/ui-v2/foundations/dot-icon.tsx`) | Header chip status dots (HDMI, OMT, NDI, Sound, Canvas) and `BadgeWithDot` |
| `rating-badge` / `rating-stars` / `star-icon` | foundations | `not used` — review/star ratings; not applicable to live operator console | — |
| `integration-icons` / `payment-icons` / `social-icons` / `logo` | foundations | `not used` — third-party brand/payment/Untitled logos; Bridgecast has its own brand mark | — |

## Composed / non-free notes

- **Toast / Notification** (`src/renderer/src/components/ui-v2/notification.tsx`): Toast notifications are PRO-only in Untitled UI React. Bridgecast composes `notification.tsx` from free parts (`FeaturedIcon`, `Button`, `@untitledui/icons`) and Bridgecast theme tokens (in repo, updated in Phase 2.1).
- **Alert** (`src/renderer/src/components/ui-v2/patterns/alert.tsx`): Alerts are PRO-only. Bridgecast composes them from `FeaturedIcon` and `Button`; used by the banners under the header (HOLD, still-slide fallback, capture, edit and orphan-deck notices) and Settings > Web pages. The download popover uses `notification.tsx`. Reference: [`docs/design/untitled-ui-reference.md`](../design/untitled-ui-reference.md).
- **Select over plain options** (`ui-v2/patterns/select-field.tsx`): wrapper over the free `select` for HDMI display, audio devices and the New event canvas.
