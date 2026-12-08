# Untitled UI React Component Catalog

Target UI library (approved 2026-12-08): **Untitled UI React** (`react-aria-components` + Tailwind CSS).

> **Note on `main`:** The Untitled UI migration (`ui-v2`) is currently paused on branch `CallMeSon/ui-v2` until dev workflow phases 1–3 land on `main`. Today `main` uses Base UI components in `src/renderer/src/components/ui/`. Check this catalog before creating any new component; when adding Untitled UI components during migration, use `npx untitledui@latest add <name>`.

Status values:
- `in repo (ui-v2)`: present on `CallMeSon/ui-v2` under `src/renderer/src/components/ui-v2/` (not yet on `main`)
- `available`: available via `npx untitledui@latest add <name>`
- `not used`: not needed in Bridgecast, with reason

## Base components

| Component | Status | Path / Add command | Notes |
|---|---|---|---|
| Avatar | `not used` | — | No user accounts or profiles in Bridgecast (offline operator console) |
| Badge | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/badge.tsx` | Tally tags (`LIVE`, `FROZEN`, `BLACK`, `KV`, `STANDBY`, `NEXT`) and status chips |
| Badge group | `available` | `npx untitledui@latest add badge-group` | Use if grouped status badges are needed |
| Button | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/button.tsx` | Primary, secondary, outline, destructive, icon buttons |
| Button group | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/button-group.tsx` | Segmented controls and grouped toolbar buttons |
| Checkbox | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/checkbox.tsx` | Boolean options in dialogs and settings |
| Dropdown | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/dropdown.tsx` | Deck menu, View menu, filter menus |
| Featured icon | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/featured-icon.tsx` | Dialog / empty-state header icon |
| Hint text | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/hint-text.tsx` | Form field help and validation text |
| Input | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/input.tsx` | Text input (includes `search-input.tsx`, `number-input.tsx` on `ui-v2`) |
| Label | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/label.tsx` | Accessible form labels |
| Pin / verification input | `not used` | — | No auth or OTP flows |
| Progress indicator | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/progress-bar.tsx` | Import progress |
| Radio group | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/radio-group.tsx` | Single-choice lists (e.g. theme, transition, display mode) |
| Select | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/select.tsx` | Audio device, display, canvas preset pickers |
| Slider | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/slider.tsx` | Volume and mixer faders |
| Tag | `available` | `npx untitledui@latest add tag` | Tokenized tag list if needed |
| Textarea | `available` | `npx untitledui@latest add textarea` | Multi-line text fields |
| Toggle (Switch) | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/toggle.tsx` | Output, auto-advance, clicker switches |
| Tooltip | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/tooltip.tsx` | Truncated tab names, boost hint, keyboard shortcut hints |

## Application components

| Component | Status | Path / Add command | Notes |
|---|---|---|---|
| Alert / Notification | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/notification.tsx` | Action errors (`role="alert"`), Black Undo toast |
| Breadcrumbs | `not used` | — | Single-level console and Home views |
| Card | `not used` | — | Flat docked panels only; no cards inside panels (`DESIGN.md` `## Do not`) |
| Date picker / Calendar | `not used` | — | No date selection in operator console |
| Empty state | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/empty-state.tsx` | Empty event library, empty search/filter results |
| Modal / Dialog | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/modal.tsx` | Settings, New event, Off air confirm, Add web page |
| Pagination | `not used` | — | Event and deck lists scroll continuously |
| Popover | `available` | `npx untitledui@latest add popover` | Header output chips (HDMI, OMT, NDI, Sound, Canvas) |
| Slideout menu | `available` | `npx untitledui@latest add slideout-menu` | Use only if an overlay drawer is approved |
| Table | `available` | `npx untitledui@latest add table` | Home list view if structured columns are needed |
| Tabs | `in repo (ui-v2)` | `src/renderer/src/components/ui-v2/tabs.tsx` | Home tabs (Recent, All, Archive), Settings sections |
