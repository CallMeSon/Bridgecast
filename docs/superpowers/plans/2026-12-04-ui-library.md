# UI library migration: plan for steps 2 to 6

> **For agentic workers:** REQUIRED SUB-SKILL: superpowers:subagent-driven-development, one task at a time. UI tasks also load the `impeccable` skill and follow `DESIGN.md` and `PRODUCT.md`.

**Goal:** Replace the hand-made controls of the operator window with shadcn components on Base UI, without changing what the operator can do.

**Architecture:** The shadcn source lives in `src/renderer/src/components/ui/`. App components keep their names, props and test ids and use it inside. Overlays portal into the body of the window their trigger is in.

**Tech stack:** shadcn style `base-vega`, `@base-ui/react`, Tailwind 4 (no preflight), `tw-animate-css`, `lucide-react`, Motion (step 6 only).

**Spec:** `docs/superpowers/specs/2026-12-03-ui-library-design.md`. Its "Rules that do not change" bind every task.

**Decision (owner, 2026-12-04):** Base UI, not Radix. Evidence: `.superpowers/ui-library/popout-spike-report.md` (gitignored, on disk in this worktree). Section 3 has the tested code for W-B1 to W-B6 named below.

## Global constraints

- Worktree `C:\Users\PC\orca\workspaces\ppt-share\ui-library`, branch `CallMeSon/ui-library`. One writer at a time, one Electron e2e suite at a time. Never `test:e2e:all`.
- Colors come from `tokens.css` through `@theme inline` in `styles/main.css`. Never add a second palette. Dark neutrals are pinned.
- Nothing under Program output changes: `OutputView`, `Program`, `SlideLayers`, `PdfLayer`, `StreamLayer`, `Slide`, `Strip`, meters.
- Keep test ids, accessible names, roles and `aria-*` meaning. Where e2e selects a CSS class, a tag name or pixels, rewrite the check in the same commit with the same meaning. Never weaken or skip a check.
- Icons: lucide. `FilePpt` and `FilePdf` stay Phosphor.
- `asChild` does not exist in Base UI: use the `render` prop.
- A disabled control whose reason must be readable stays focusable (`aria-disabled`, not `disabled`), as today.
- Overlay `z-index` is 200, above dockview's sash (99).
- Do not move the OS pointer in tests. Do not close or kill a PowerPoint the test did not start.
- Read the Context7 docs of Base UI, shadcn, Tailwind 4 or Motion before using their API.
- Delete the old CSS of a control in the commit that removes its last use. Grep the class in `src/` and `e2e/` first.
- Checks before each commit: `npm run typecheck`, `npx vitest run`, eslint on the changed files (no new errors; `Delete CR` warnings come from the Windows checkout), then the e2e suites named by the task.
- Commits: `git -c user.name="Gerson Sebastian" -c user.email="sebastiangerson24@gmail.com" commit`, only own files, no AI attribution.
- Three failed tries on one problem: stop and report the file, command and error.

## Step 2: controls without overlays

### Task 1: registry base and Button

Files: `components.json`, `package.json`, `components/ui/button.tsx` (new), every `.btn` user, `styles/app.css`.

- [ ] Set `"style": "base-vega"` in `components.json`. Pin `@base-ui/react` to an exact version. Add Button with `npx shadcn@4.24.0 add button`. Restore `styles/main.css` if the CLI touched it.
- [ ] Variants: `default` (primary, accent fill), `outline` (today's plain `.btn`), `ghost` (`.quiet`), `destructive` (solid alert fill, for Delete and Off air), `hold` (accent-soft fill, accent border and accent ink while `aria-pressed=true`, changes without transition). Sizes: `sm`, `default`, `icon`, `icon-sm`, and `transport` (52 px).
- [ ] Default `type="button"`. A disabled look for both `disabled` and `aria-disabled=true`, without `pointer-events-none` on `aria-disabled`.
- [ ] Replace `.btn`, `.btn.sm`, `.btn.primary`, `.btn.danger`, `.btn.alert`, `.btn.quiet` everywhere, including `PrepareView.tsx`. Keep the inline confirm of `OffAirButton`.
- [ ] Remove the `.btn` CSS that has no users left.
- [ ] E2E: `smoke`, `layout`, `settings`, `web`. Look at a screenshot of the console in dark and light.
- [ ] Commit `feat(ui): library buttons`.

### Task 2: Badge, Kbd, Alert, Progress, Switch

Files: `components/ui/{badge,kbd,alert,progress,switch}.tsx` (new), `StatusTag.tsx`, `Switch.tsx`, `ActionError.tsx`, `CaptureWarning.tsx`, `HoldWarning.tsx`, `NativeNotices.tsx`, `OrphanDecksWarning.tsx`, `UpdateBanner.tsx`, `NdiSection.tsx`, `OmtSection.tsx`, `WebChromeSection.tsx`, the import progress in `Library.tsx`, `kbd` users, `styles/app.css`.

- [ ] `StatusTag` uses Badge with six variants. Each keeps color, word and icon rules of today (word stays in the DOM when only the icon shows). No transition on tags.
- [ ] `Switch` keeps its props and the written On/Off beside it. Base UI renders a `span role=switch` with a hidden input by default: use `nativeButton` with `render={<button type="button" />}` so it stays a button, never submits a form, and keeps `aria-disabled` behavior (focusable, click does nothing). Click target at least 24 px high.
- [ ] Banners use Alert, keep their current `role` (status or alert) and never take the focus.
- [ ] E2E: `smoke`, `settings`, `update`, `native`, `new-event`.
- [ ] Commit `feat(ui): library badges, alerts, progress and switches`.

### Task 3: icons

Files: every import of `@phosphor-icons/react`, `styles/app.css` (icon sizes only).

- [ ] Use the approved icon table in `C:\Users\PC\orca\workspaces\ppt-share\dock-layout\.superpowers\ui-library\ui-demo\src\page\icons.tsx`. Read only, do not change that worktree.
- [ ] Keep `aria-hidden` and sizes. `FilePpt` and `FilePdf` stay.
- [ ] E2E: `smoke`, `layout`. Look at screenshots in both themes.
- [ ] Commit `feat(ui): lucide icons`.

## Step 3: inputs

### Task 4: Slider

Files: `components/ui/slider.tsx` (new), `VolumeSlider.tsx`, `MixerFader.tsx`, `MediaBar.tsx`, `package.json` (remove `@radix-ui/react-slider` once unused), `lib/blur-on-mouse-up.ts` (new, W-B6).

- [ ] Arrow = 1, PageUp/PageDown = 10 through `faderStep`, Home/End, `aria-valuetext` in percent, and the 100% mark above 100 stay. The test id goes on the real `input[type=range]` of the thumb, so `fill` and `inputValue` in e2e still work where possible.
- [ ] After a mouse drag on the console the arrows change slides again (W-B6). Inside a dialog or `[data-no-shortcuts]` the focus stays.
- [ ] The mixer fader scale and the meters stay. A drag may not render the whole mixer 60 times a second: keep today's `render-count` checks green.
- [ ] E2E: `mixer`, `media`, `popout`, `settings`.
- [ ] Commit `feat(ui): library sliders`.

### Task 5: ToggleGroup, Tabs, Input, Select

Files: `components/ui/{toggle,toggle-group,tabs,input,label,select}.tsx` (new), `Segmented.tsx`, `CanvasPicker.tsx`, `AppearanceSection.tsx`, `Header.tsx` (`ThemeSwitch`), `Home.tsx` tabs, `AudioDevicePicker.tsx`, `HdmiSection.tsx`, `NetworkSection.tsx`, `DeckSettings.tsx`, text inputs of the dialogs, `components/ui/portal.tsx` (new), `dock/` panel wrapper, `App.tsx` (`MODAL`).

- [ ] `Segmented` keeps `role=radiogroup`/`radio`, one Tab stop, arrows that move and choose, wrap-around, and never an empty choice. If ToggleGroup cannot give these roles, use Base UI RadioGroup with the toggle-group look. Same blur rule as Task 4.
- [ ] `portal.tsx`: one context `PortalContainer` with the body of the window the panel is in, set where a dock panel mounts and updated when it moves to another window. Default `document.body`. Hook `useCloseOnWindowLeave(onClose)` (W-B4). Unit test for the pure part.
- [ ] Select uses `alignItemWithTrigger={false}`, the portal container and `data-no-shortcuts`. Extend `MODAL` and the shortcut guard so that Space, arrows, F, B, K and N never fire through any open overlay (W-B3).
- [ ] Test ids of the old `<select>` move to the trigger. In e2e replace `selectOption` with one helper in `e2e/` that opens the list and picks by name.
- [ ] E2E: `settings`, `layout`, `network`, `popout`, `new-event`.
- [ ] Commit `feat(ui): library toggles, tabs, inputs and selects`.

## Step 4: dialogs

### Task 6: Dialog and AlertDialog

Files: `components/ui/{dialog,alert-dialog}.tsx` (new), `AddWebDialog.tsx`, `EventCanvasDialog.tsx`, `LayoutDialog.tsx`, `SettingsDialog.tsx`, `NewEventDialog.tsx`, any other `.modal-scrim` or `<dialog>` user, `App.tsx`, `useAnchorBody.ts` (remove), `styles/{app,dock}.css`.

- [ ] Opens in the window of its trigger, traps Tab there, returns the focus, closes on Escape, and closes when that window closes. The other window stays usable.
- [ ] W-B2 in `dock.css`: `[data-base-ui-inert] .dv-sash { pointer-events: none }`.
- [ ] Today's rule about a click outside and unsaved input stays per dialog. The folder drop area of New event stays.
- [ ] New e2e checks in `popout.mjs`: Tab and Shift+Tab stay inside a dialog in a pop-out, and the main window still scrolls and takes clicks.
- [ ] E2E: `new-event`, `settings`, `web`, `layouts`, `popout`, `smoke`.
- [ ] Commit `feat(ui): library dialogs`.

## Step 5: menus, popovers, tooltips

### Task 7: menus

Files: `components/ui/{dropdown-menu,context-menu}.tsx` (new), `ViewMenu.tsx`, `Library.tsx`, `SectionRow.tsx`, `Home.tsx`, `EventTabs.tsx` (overflow menu), `menuNav.ts` (remove).

- [ ] `context-menu.tsx` uses W-B1 (`Menu.Root modal={false}` with a virtual anchor). The stock ContextMenu locks the scroll of the main window.
- [ ] The kebab button and the right click open the same items. Keyboard context-menu key works. Menus close on window blur (W-B5) and when their window closes (W-B4), and stay inside a 400x300 window.
- [ ] Disabled items that explain themselves keep the reason readable.
- [ ] E2E: `smoke`, `layouts`, `dock`, `popout`, `new-event`.
- [ ] Commit `feat(ui): library menus`.

### Task 8: popovers and tooltips

Files: `components/ui/{popover,tooltip}.tsx` (new), `OutputMenu.tsx`, `DeckSound.tsx`, `ClickerChip.tsx`, `TransportBar.tsx`, `Header.tsx`, `ZoomControls.tsx`, `dock/HeaderActions.tsx`.

- [ ] One output popover at a time, owns its keys (`data-no-shortcuts`), Escape returns to the chip, and the Select inside it does not close it.
- [ ] Tooltips replace `title` only on icon buttons. The accessible name stays on the button. A tooltip is never the only place of a status.
- [ ] The Black toast with Undo stays the app's own live region (works in every window), with the library look. No `sonner`.
- [ ] E2E: `settings`, `network`, `mixer`, `layout`, `popout`, `tour`.
- [ ] Commit `feat(ui): library popovers and tooltips`.

## Step 6: motion, cleanup, docs

### Task 9: Motion

Files: `package.json` (`motion`, exact version), `components/ui/motion.tsx` (new), `Segmented.tsx`, deck list order in `Library.tsx`, banners.

- [ ] `LazyMotion` with `domMax`, `MotionConfig` bound to the system setting and the app's own reduce-motion setting. Only the segmented thumb, list reorder and banner enter/leave move. 120 to 200 ms, no bounce. LIVE, Off air, Black, Freeze and KV stay instant.
- [ ] E2E: `layout`, `smoke`, `popout`.
- [ ] Commit `feat(ui): motion for lists, thumbs and banners`.

### Task 10: cleanup and docs

- [ ] Remove unused rules from `app.css`, unused tokens and unused dependencies. Check each class by grep in `src/` and `e2e/`.
- [ ] Update `DESIGN.md`, `PRODUCT.md` (only behavior that changed), `CLAUDE.md` (one line: UI components are in `components/ui`, Base UI, layer order) and `docs/test-checklist.md` (field checks on Windows: pop-out on a second screen, 125% scale, touch).
- [ ] Run all suites of `test:e2e:all` one by one, also `test:e2e:media-omt`. Record the time and result of each.
- [ ] Commit `docs: UI library` and `refactor(ui): remove the old control styles`.

## After the last task

Ask the owner to look at the app in dark and light, then ask before merge and push.
