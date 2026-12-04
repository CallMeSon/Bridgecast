# Dockable Layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the fixed three-column operator console with a dockview layout (drag, group, resize, View menu, pop-out windows with header buttons, preset and saved layouts), loaded over a privileged `app://` scheme in packaged builds.

**Architecture:** Main registers `app://bridgecast/`, which serves `out/renderer` (whitelist plus traversal guard, like `slide-protocol.ts`), and all four renderer windows load from it. The operator renderer hosts `DockviewReact`; every region becomes a panel that reads App's state from one `ConsoleContext`, so dockview can render it into a pop-out document while state, IPC and audio stay in the operator window. Every layout (default, preset, saved, restored) is one `SerializedDockview` JSON built or repaired by pure modules and applied through `api.fromJSON(json, { reuseExistingPanels: true })`.

**Tech Stack:** Electron 45, React 19, TypeScript, electron-vite, `dockview-react` 8.10.0 (exact), Vitest (node, no jsdom), Playwright driving Electron.

**Spec:** `docs/superpowers/specs/2026-11-28-dockable-layout-design.md` (updated 2026-11-29; source of truth, includes the spike result). Executors read both.

**Code baseline:** `CallMeSon/dev` at `45d0068` (Audio Mixer, header fixes, perf pass, exclusive clicker and macOS slideshow are in). Line numbers below refer to that commit; search by symbol if they moved.

## Global Constraints

- `dockview-react` pinned exactly `8.10.0` (`npm install --save-exact dockview-react@8.10.0`; `npm ls dockview-core` also says 8.10.0). No hand-built docking. Floating groups stay off.
- Dark palette is pinned (Tuning B: `--bg #13141b`, `--panel #1c1d27`, `--raised #272936`, `--text #e4e6ee`; `PANEL.dark` in `appearance.ts` equals `--panel`). Map the dockview theme to existing tokens; do not add, retune or restore palette values.
- `file://` pop-outs are refused by dockview (it requires same origin and refuses `file:`). The window-open handler must return `allow` with `webPreferences { sandbox: false, contextIsolation: true }`, or `window.open` returns null.
- Program is locked in the main window: no close, no pop-out, no header buttons, no drag, no drop into its group.
- Switching, Reset, saving, renaming, deleting, popping out and docking change only the layout. Program state, HOLD, what is on air and sound are never touched.
- Every key that works with focus in the main window works with focus in a pop-out (all of `keyToAction` plus component handlers). Text inputs and `data-no-shortcuts` hosts keep their own keys. The clicker's keyboard hook releases keys when any Bridgecast window has focus (`index.ts` `bridgecastFocused`), so pop-outs must handle them in the renderer.
- The pop-out document never calls IPC, creates no `AudioContext`, plays no media. No new window role. `isAppPageUrl` keeps refusing `popout.html`.
- Panels use dockview `renderer: 'always'`.
- A broken or old stored layout never leaves a blank window: fall back to the source layout, then the Default preset.
- Layout names: 1 to 40 characters, trimmed, unique case-insensitive. Preset names `Default`, `Audio`, `Compact` count as taken.
- Operator window: `backgroundThrottling: false`.
- Tests: Vitest node env, no jsdom; logic lives in plain `.ts`. Prettier: no semicolons, single quotes, width 100. No new lint errors (8 known). User-facing copy English.
- Tasks marked **[UI]**: implementer loads the `impeccable` skill and follows `DESIGN.md` / `PRODUCT.md`.
- Check Context7 (`/dockview/dockview`, `/electron/electron`) before using dockview or Electron APIs. dockview names in this plan were checked against the 8.10.0 package types; re-check any a step marks "verify".
- **E2E: one suite at a time** (the PC is under memory pressure). Never run `test:e2e:all`. Build once (`npx electron-vite build`), then `node e2e/<suite>.mjs` one after another, each finished before the next starts. On Linux headless, prefix with `xvfb-run -a -s '-screen 0 2640x1520x24'`.
- First run in a fresh worktree: `npm ci` (there is no `node_modules`).
- Commits: `git -c user.name="Gerson Sebastian" -c user.email="sebastiangerson24@gmail.com" commit ...`; no Claude/AI attribution; stage only own files; never commit `dist/`, `out/`, native output, `.superpowers/`. Do not push.

## Review Focus

1. A focused header button or dockview tab and a key press: Space/Enter must activate the control and **not** take the next slide; Delete/Backspace on the Program tab must **not** close Program (dockview's own tab key handler does both without the guard) (Task 9 `tabKeyPolicy`, Task 10 e2e).
2. App quits with pop-outs open: dockview docks them back during teardown; that must not overwrite the stored layout (Task 6 saver `freeze`, Task 10 restart e2e).
3. Stored layouts are corrupt, from a newer format, or name unknown panels: default layout or "broken" row, never a blank window, never silently overwritten (Tasks 3, 4, 6).
4. Focus in a pop-out while the main window shows a modal, the Off air question, an output popover or the View menu: no stray Next/Black (Task 9, Task 10 e2e).
5. A pop-out's saved position is on an unplugged monitor: it opens fully on the primary display, also when it comes from switching to a saved layout (Task 8, Task 11 e2e).

## Task list

| # | Task | UI |
|---|---|---|
| 1 | `app://` scheme for all four windows | |
| 2 | Pin dockview, capture real layout JSON | |
| 3 | Pure layout module: registry, presets, repair, modified check | |
| 4 | Pure saved-layout store: names, operations, versioned persistence | |
| 5 | DockArea: every region (and Audio) becomes a panel | UI |
| 6 | Persist, restore, fallback | |
| 7 | View menu: Panels and Reset layout | UI |
| 8 | Main: pop-out window handler, display clamp, throttling | |
| 9 | Per-window listeners and key rules | UI |
| 10 | Pop-out: header buttons, dock back, recovery | UI |
| 11 | Layouts: switching, dialogs, View menu section | UI |
| 12 | Docs, field checklist, full regression | |

## File Structure

- Create in `src/main/`: `app-protocol.ts` (scheme paths, pure), `renderer-load.ts`, `legacy-storage.ts`, `popout-policy.ts` (pure), each pure one with a `.test.ts`.
- Create `src/renderer/popout.html`; second renderer input in `electron.vite.config.ts`.
- Create in `src/renderer/src/dock/`: `panels.ts` (registry, presets, repair, signature), `saved-layouts.ts` (store), `layout-saver.ts` (debounce/freeze), all pure with tests; `ConsoleContext.tsx`, `DockArea.tsx`, `panel-components.tsx`, `HeaderActions.tsx`, `popout-window.ts`.
- Create `src/renderer/src/operator-windows.ts` (+test), `components/{UpNext,DeckPanel,NotesPanel,ViewMenu,LayoutDialog}.tsx`, `styles/dock.css`.
- Delete: `components/{NextPanel,PanelSection,Splitters}.tsx`, `panel-sections.ts`, `panel-sections.test.ts`. `layout.ts` stays (maps old sizes).
- E2E: `e2e/app-scheme.mjs`, `e2e/dock.mjs`, `e2e/popout.mjs`, `e2e/layouts.mjs`, `e2e/fixtures/seed-file-ls.cjs`.

---

## Phase 1: app:// scheme

### Task 1: `app://` scheme serves the renderer to all four windows

**Files:**
- Create: `src/main/app-protocol.ts`, `app-protocol.test.ts`, `renderer-load.ts`, `legacy-storage.ts`, `legacy-storage.test.ts`, `e2e/app-scheme.mjs`, `e2e/fixtures/seed-file-ls.cjs`, `src/renderer/popout.html`
- Modify: `electron.vite.config.ts`; `src/main/index.ts` (`registerSchemesAsPrivileged` ~214; `fromAppWindow` ~279; `videoResponse` headers ~337-347; `registerSlideProtocol` ~375-413; `createWindow` load branch ~1935; `app.whenReady` ~1972); `display-output.ts` ~324; `net-output.ts` ~95; `web/prepare-window.ts` ~160; `web/host-rules.ts` `isAppPageUrl` ~58 (+test); `permissions.ts` `isOwnOrigin` ~11 (+test); `package.json`

**Interfaces (produces):**
- `app-protocol.ts`: `APP_SCHEME = 'app'`, `APP_HOST = 'bridgecast'`, `APP_ORIGIN = 'app://bridgecast'`; `appUrl(file: string, hash?: string): string`; `resolveAppRequest(url: string, root: string): { file: string } | { status: 400 | 403 | 404 }`; `appMime(file: string): string | null`; `slideCorsOrigin(origin: string | null, devUrl: string | undefined): string | null`
- `renderer-load.ts`: `loadRenderer(win: BrowserWindow, hash: string): Promise<void>` (dev with `ELECTRON_RENDERER_URL`: `loadURL(devUrl + (hash ? '#' + hash : ''))`; else `loadURL(appUrl('index.html', hash))`)
- `legacy-storage.ts`: `LEGACY_KEYS`, `pickLegacyKeys(all: Record<string, unknown>): Record<string, string>`, `migrateLocalStorage(userData: string, rendererDir: string): Promise<void>`
- `isOwnOrigin` true for `app://bridgecast`; `isAppPageUrl` true for `app://bridgecast/index.html` (any hash/query), false for `popout.html`, other hosts and paths.

Decisions: all four windows move to `app://` (`grab-poster.ts` keeps `file://` for its isolated window). localStorage is copied once by main: a hidden window on `file://<renderer>/popout.html` reads the whitelisted keys, a hidden window on `app://bridgecast/popout.html` writes them, marker `<userData>/ls-migrated` stops a second run; dev runs are not migrated. `slide` already has `corsEnabled` and video sends `access-control-allow-origin: *`; image/PDF/thumb responses send none and pdf.js fetches `source.pdf` cross-origin, so add the header there with the app's own origin only (never `*`: deck files must not be readable by web pages).

- [ ] **Step 1: Failing tests.**
  - `resolveAppRequest('app://bridgecast/index.html', root)` → `{ file: path.join(root,'index.html') }`; `'app://bridgecast/'` and `'app://bridgecast'` → index.html; query and hash ignored.
  - `/../secret.js`, `/%2e%2e/secret.js`, `/assets/..%2f..%2fx.js`, `/a\\..\\b.js` → 403. Wrong host, wrong scheme, userinfo, port → 400.
  - Whitelist `html js mjs css woff woff2 ttf png jpg jpeg svg ico json wasm map`; anything else (also no extension) → 403. `appMime('x.mjs') === 'text/javascript'`, `appMime('a.woff2') === 'font/woff2'`, `appMime('a.exe') === null`.
  - `appUrl('index.html','/output?role=omt') === 'app://bridgecast/index.html#/output?role=omt'`.
  - `slideCorsOrigin`: `app://bridgecast` → itself; the dev origin → itself only when `devUrl` is set; `https://evil`, `null` → `null`.
  - `pickLegacyKeys` keeps exactly `theme, accent, accent-custom, reduce-motion, app-tour, home-view, home-guide, prepare-view, panel-layout, panel-tab, panel-open` with string values.
  - Add the `app://bridgecast` cases to `host-rules.test.ts` and `permissions.test.ts`.
- [ ] **Step 2:** `npx vitest run src/main` → new tests FAIL.
- [ ] **Step 3:** Implement. Decode the path once (try/catch → 400), refuse `..`, backslash and NUL segments, then `isInside` from `slide-protocol.ts` as second guard. `npx vitest run src/main` → PASS.
- [ ] **Step 4: Wire main.** Add `{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }`. In `whenReady`, before any window: `protocol.handle('app', …)` using `resolveAppRequest(req.url, join(__dirname,'../renderer'))` + `net.fetch(pathToFileURL(file))` with `content-type` from `appMime` and `cache-control: no-store`; then `await migrateLocalStorage(...)`. Replace the four `loadFile` branches with `loadRenderer`. Pass the app origin through `fromAppWindow`. Add the CORS header to slide image/PDF/thumb responses and update the comment above `videoResponse` headers. Leave `will-navigate` guards alone.
- [ ] **Step 5:** `popout.html`: `<div id="root"></div>`, the same CSP meta as `index.html`, no script. Add `build.rollupOptions.input { index, popout }` to the renderer block; confirm `out/renderer/popout.html` after build. `seed-file-ls.cjs`: Electron script that sets `userData` from `PPT_SHARE_USER_DATA`, loads `out/renderer/popout.html` by `loadFile`, writes `theme=light`, `app-tour=done`, `home-guide=hidden`, quits.
- [ ] **Step 6: `e2e/app-scheme.mjs`** (`linuxArgs`, temp userData; `PPT_E2E_EXE` runs a packaged build): window URL starts `app://bridgecast/index.html`; fonts loaded; no console error with `Refused`/`CORS`; import `fixtures/sample.pdf`, thumbnail has `naturalWidth > 0`; a vector PDF page and a `<video crossorigin>` render on the output; HDMI and OMT windows start `app://bridgecast/index.html#/output`; Prepare starts `…#/prepare`; `fetch('app://bridgecast/../x')` is 4xx; after the seed script `data-theme === 'light'`; changing the theme then relaunching keeps the new value.
- [ ] **Step 7:** `package.json`: `"test:e2e:app-scheme": "electron-vite build && node e2e/app-scheme.mjs"`; append it to `test:e2e:all`.
- [ ] **Step 8: Verify** `npm run typecheck && npx vitest run`, then one by one: `app-scheme`, `smoke`, `network`, `web`, `media`, `web-bridge`, `native`, `mixer` (worklets, PDF worker, video and snapshots under the new origin). Packaged proof: `npm run build:unpack`, then `PPT_E2E_EXE=dist/win-unpacked/bridgecast.exe node e2e/app-scheme.mjs` (Linux: `dist/linux-unpacked/bridgecast`).
- [ ] **Step 9: Commit** `feat(app): load the renderer over a privileged app:// scheme`.

**Done when:** all suites above pass on `app://` and the packaged run passes.

---

## Phase 2: dockview

### Task 2: Pin dockview and capture real layout JSON

**Files:** Modify `package.json`, `package-lock.json`. Create `src/renderer/src/dock/fixtures/{default,popout}.json`, `README.txt` (how they were made).

- [ ] **Step 1:** `npm install --save-exact dockview-react@8.10.0`; `npm ls dockview-core dockview-react` → both 8.10.0.
- [ ] **Step 2:** Throwaway script (not committed) in the dev app: mount `DockviewReact` with stub panels in the default arrangement, write `api.toJSON()` to `default.json`; `addPopoutGroup(panel)` and write `popout.json`. Record in `README.txt`: shapes of `grid.root` (branch/leaf, `size`), `panels[id]`, `popoutGroups[i]` (`data` or `grid`, `position {left,top,width,height}`, `gridReferenceGroup`).
- [ ] **Step 3:** `npm run typecheck` → pass. Commit `chore(deps): pin dockview-react 8.10.0`.

**Done when:** fixtures are real dockview output and committed.

### Task 3: Pure layout module (`dock/panels.ts`)

**Files:** Create `src/renderer/src/dock/panels.ts`, `panels.test.ts`.

**Interfaces (produces; no DOM, no dockview runtime import, `import type` only):**
```ts
export type PanelId = 'program'|'decks'|'strip'|'up-next'|'deck-settings'|'notes'|'audio'
export const PANELS: readonly { id: PanelId; title: string; locked: boolean }[]
// titles: Program, Decks, Slide strip, Up next, Deck settings, Notes, Audio; only program locked
export type PresetId = 'default'|'audio'|'compact'
export const PRESETS: readonly { id: PresetId; name: 'Default'|'Audio'|'Compact' }[]
export interface Sizes { left: number; right: number; strip: number }
export function presetLayout(id: PresetId, width: number, height: number,
  opts?: { sizes?: Sizes; activeTab?: 'deck-settings'|'notes'|'audio' }): SerializedDockview
export function repairLayout(json: unknown):
  { ok: true; layout: SerializedDockview } |
  { ok: false; reason: 'bad-shape'|'no-program'|'program-in-popout' }
export function placementFor(id: PanelId, open: ReadonlySet<PanelId>):
  { referencePanel: PanelId; direction: 'left'|'right'|'above'|'below'|'within' }
export interface Signature { shape: string; sizes: number[]; popouts: number[] }
export function signature(layout: SerializedDockview): Signature
export function sameLayout(a: Signature, b: Signature): boolean
export function legacySizes(stored: string | null, width: number, height: number): Sizes
export function legacyActiveTab(value: string | null): 'deck-settings'|'notes'|'audio'
```

Preset arrangements (every panel open, no pop-outs, `renderer: 'always'`, Program leaf `locked: 'no-drop-target'` and `tabComponent: 'locked'`, minimums width 200 / height 120, Program width 420):
- `default`: columns Decks (`legacy left`, 288; 256 under 1180) | Program over Slide strip (176) | Up next over tab group [Deck settings, Notes, Audio] (352; 288 under 1180).
- `audio`: columns tab group [Decks, Up next, Deck settings, Notes] (256) | Program over Slide strip | Audio (420; 360 under 1280).
- `compact`: columns tab group [Decks, Up next, Deck settings, Notes, Audio] (256) | Program over Slide strip (140).

`repairLayout`: drop unknown panel ids from `panels`, every leaf's `views`, `activeView` and pop-out groups; remove emptied leaves, branches and pop-outs; drop `floatingGroups`; force Program's lock, tab component and `renderer: 'always'` on all panels.
`signature`: `shape` = tree of tab-ordered panel ids plus orientations and pop-out membership (ignores `activeView`, `activeGroup`, group ids); `sizes` = each node's fraction of its parent; `popouts` = positions. `sameLayout`: equal shape, sizes within 0.01, positions within 8 px.

- [ ] **Step 1: Failing tests:** 7 unique ids, only `program` locked; for each preset: every id exactly once, `repairLayout` returns it unchanged, no `popoutGroups`; default preset at 1440×900 has widths 288/352 and strip 176; audio preset has Program and Audio in the same row; compact has two columns; `repairLayout`: both fixtures ok; extra `ghost` panel removed from `panels` and views; no program → `no-program`; program inside a pop-out → `program-in-popout`; `null`, `'x'`, `[]`, `{}` → `bad-shape`; a leaf holding only `ghost` disappears; a layout without `audio` stays ok and does not gain it. `signature`: same layout at doubled width → same; changed `activeView` → same; tab moved to another group → different; one column +5% → different; pop-out moved 40 px → different. `legacySizes(null,1440,900)` → `{288,352,176}`; valid JSON → those; garbage → defaults. `legacyActiveTab`: `'info'`→`notes`, `'audio'`→`audio`, else `deck-settings`. `placementFor('audio', new Set(['program','deck-settings']))` → within deck-settings; reference closed → `{referencePanel:'program', direction:'right'}`.
- [ ] **Step 2:** `npx vitest run src/renderer/src/dock` → FAIL. **Step 3:** implement. **Step 4:** PASS, `npm run typecheck`.
- [ ] **Step 5: Commit** `feat(dock): panel registry, presets, repair and layout signature`.

**Done when:** tests pass and the module imports nothing with a DOM.

### Task 4: Pure saved-layout store (`dock/saved-layouts.ts`)

**Files:** Create `saved-layouts.ts`, `saved-layouts.test.ts`.

**Interfaces:**
```ts
export const LAYOUTS_KEY = 'dock-layouts', WORKING_KEY = 'dock-working', FORMAT = 1
export interface SavedLayout { id: string; name: string; layout: unknown }
export interface Store { layouts: SavedLayout[]; readOnly: boolean }  // readOnly: newer format
export interface Working { sourceId: string; layout: unknown; baseline: Signature | null }
export function checkName(name: string, taken: readonly string[]):
  { ok: true; name: string } | { ok: false; error: string }
export function parseStore(raw: string | null): Store
export function serializeStore(store: Store): string      // { version: 1, layouts }
export function saveAs(store, name, layout, newId: () => string): { store: Store; id: string } | { error: string }
export function rename(store, id, name): { store: Store } | { error: string }
export function remove(store, id): Store
export function update(store, id, layout): Store
export function isBroken(entry: SavedLayout): boolean       // repairLayout fails
export function parseWorking(raw: string | null): Working | null
export function sourceLabel(store, sourceId, modified: boolean): string  // "Default (modified)"
```
Error copy: `Enter a name.`, `Use 40 characters or fewer.`, `A layout with this name already exists.`

- [ ] **Step 1: Failing tests:** names trimmed; empty/blank refused; 40 ok, 41 refused; duplicate differing only in case refused; preset names refused; renaming a layout to its own name in another case allowed; `saveAs`/`rename`/`remove`/`update` return new stores and leave the input untouched; `parseStore(null)` and garbage → empty, writable; `{version: 2}` → empty, `readOnly: true`, and every operation returns an error or the same store; an entry without a string id/name is skipped; an entry with a bad `layout` is kept and `isBroken`; round trip; `parseWorking` garbage → `null`; `sourceLabel` for preset, saved, modified, and unknown id (→ `Default`).
- [ ] **Step 2:** FAIL. **Step 3:** implement. **Step 4:** `npx vitest run src/renderer/src/dock` PASS.
- [ ] **Step 5: Commit** `feat(dock): saved layout store`.

**Done when:** tests pass.

### Task 5 **[UI]**: DockArea replaces the three columns

**Files:**
- Create: `dock/{ConsoleContext,DockArea,panel-components}.tsx`, `components/{UpNext,DeckPanel,NotesPanel}.tsx`, `styles/dock.css`
- Modify: `App.tsx` (panel-tab state ~178-190; `navigation`/`deckSettings`/`audio` memos ~1262-1337; `<main>` JSX ~1452-1584), `main.tsx` (CSS imports), `styles/app.css` (`main` grid ~989-1013, `footer`/`.th` ~2605-2655, splitter block ~2792-2885, `.update-banner` width ~2937 using `--right-w`, `.right .tabs` underline rules ~4478-4560), `app-tour.ts` (declare `KeyValueStore` there; update `app-tour.test.ts`)
- Delete: `components/{NextPanel,PanelSection,Splitters}.tsx`, `panel-sections.ts`, `panel-sections.test.ts`
- Modify e2e: `smoke.mjs` (Controls tab clicks ~2155, ~3021, ~3191; "Resizable panels" ~2949-3009), `layout.mjs` (`panelTab` ~186; Controls/Info clicks ~299, ~635, ~776, ~788; splitter sweep ~400-431), `mixer.mjs` (`--right-w` ~344)

**Interfaces:**
- `ConsoleContext.tsx`: `ConsoleProps { library, program, stageNotices: ReactNode, strip, upNext: {decks, sections, state, webStatuses, versions, navigation}, deckPanel: {state, onAction, deckSettings}, notes: {decks, state, sections}, audio: Omit<ComponentProps<typeof AudioMixer>,'active'> }` (component entries are `ComponentProps<typeof X>`); `ConsoleContext`, `useConsole()`.
- `DockArea.tsx`: `DockHandle { api(): DockviewApi | null; openPanel(id): void; apply(layout: SerializedDockview): Promise<void> }`; props `{ handleRef, onOpenPanels(ids: ReadonlySet<PanelId>): void }`. `apply` = `api.fromJSON(layout, { reuseExistingPanels: true })` then `await api.popoutRestorationPromise`.
- `panel-components.tsx`: `PANEL_COMPONENTS satisfies Record<PanelId, FunctionComponent<IDockviewPanelProps>>`, `TAB_COMPONENTS` (`locked`: no close button).

Rules:
- Extract, do not rewrite. `UpNext` = `NextPanel` card logic plus `navigation`, root `<aside className="right" data-testid="right-panel" aria-label="Up next">`. `DeckPanel` = Transition `Segmented`, "Continue to next deck" `Switch` (ids kept), `deckSettings`. `NotesPanel` = `.notes`. Keep testids `transition-section`, `deck-settings-section`, `notes-section`. The old collapsible `PanelSection` chrome goes.
- `AudioMixer`'s `active` = panel visibility (`props.api.isVisible` + `onDidVisibilityChange`), so meters tick only when shown (perf pass). Its gear keeps opening the `DeckSound` popover; do not change that.
- Program panel body is today's `section.stage-col` (banners plus `Program`); Strip panel body is `footer`. Memoised bodies stay memoised: a zoom change must not re-render Library, Strip, Up next or Audio (`soak.mjs` render counts).
- `main` stays mounted as dock host, so Home hides it without unmounting.
- `onWillDragPanel` / `onWillDragGroup`: `preventDefault()` for Program. `disableFloatingGroups`.
- Starting or replaying the tour opens the Decks panel first (its spotlight needs `[data-testid=add-files]`).
- Theme: `theme={{ name: 'bridgecast', className: 'dockview-theme-bridgecast' }}`; map every `--dv-*` variable to existing tokens in `dock.css`, both themes. Selectors under `.app`, `main` or `.right` ancestors must still match inside a pop-out: scope panel styles to the panel's own root.
- Strip thumbnails: make the strip panel a `container-type: size` and replace `var(--strip-h, 176px)` in `.th` with `100cqh`.
- `.update-banner` width becomes `min(420px, calc(100vw - 16px))`.

- [ ] **Step 1:** `panel-components.test.ts`: keys of `PANEL_COMPONENTS` equal `PANELS` ids; `TAB_COMPONENTS.locked` exists → FAIL.
- [ ] **Step 2:** Implement; `onReady` applies `presetLayout('default', …, { sizes: legacySizes(localStorage.getItem('panel-layout'), …), activeTab: legacyActiveTab(localStorage.getItem('panel-tab')) })`. Delete the five files.
- [ ] **Step 3:** Update e2e: tab clicks use the dockview tab `getByRole('tab', { name: 'Deck settings' | 'Notes' | 'Audio' })` (verify dockview tabs expose `role=tab` with the title); splitter drags become `.dv-sash` drags (verify class); remove `splitter-*` dblclick/keyboard checks; `mixer.mjs` narrows the Audio panel with a sash instead of `--right-w`.
- [ ] **Step 4:** Add to `layout.mjs`: with the Output popover open and with a header popover over the dock, `elementFromPoint` at its centre is inside the popover (always-rendered panels must not paint over it); on Home no panel content is visible; the `DeckSound` popover opened from the mixer gear lies inside the viewport.
- [ ] **Step 5: Verify** `npm run typecheck && npx vitest run`; one by one `smoke`, `layout`, `mixer`, `tour`, `settings`, `new-event`. Compare a screenshot with today's console at 1440×900 and 1024×640.
- [ ] **Step 6: Commit** `feat(dock): console regions become dockview panels`.

**Done when:** suites pass and the default screen looks like today's.

### Task 6: Persist, restore, fall back

**Files:** Create `dock/layout-saver.ts` (+test), `e2e/dock.mjs`. Modify `DockArea.tsx`, `src/main/index.ts` (`createWindow` adds `e2e=1` to `hashParams` under `PPT_OUTPUT_DUMP`), `main.tsx`, `package.json`.

**Interfaces:**
- `createLayoutSaver({ write(json: string), delayMs, schedule?, cancel? }): { save(get: () => string), flush(), freeze() }` — debounced, last getter wins; `freeze` flushes then ignores all later saves.
- `DockHandle` gains `source(): { id: string; modified: boolean }`, `setSource(id: string): void` (rebaselines from the live layout), `onSourceChange(cb): () => void`.
- Test hook: with `e2e=1`, `window.__dock = handle`.

Modified state: after every `apply` finishes, `baseline = signature(api.toJSON())`. `modified = !sameLayout(signature(api.toJSON()), baseline)`. On window resize, if unmodified before, take the new signature as baseline (min sizes can change proportions). Recompute on `onDidLayoutChange` and `onDidPopoutGroupPositionChange`. Persist `{ sourceId, layout, baseline }` under `WORKING_KEY` (400 ms); on restore, a stored layout equal to its stored baseline is rebaselined from the live layout, else the stored baseline is kept.

Restore order: working layout (`repairLayout`, then `apply` in try/catch) → its source (preset or saved) → Default preset. Register the `beforeunload`/`pagehide` handler (`flush(); freeze()`) **before** the first `apply`, so it runs before dockview's own pop-out teardown listener.

- [ ] **Step 1: Failing saver tests** (injected timer): three saves → one write with the last; idle `flush` writes nothing; `flush` after `save` writes now and the timer is a no-op; after `freeze` nothing is written; `freeze` with a pending save writes it first. Run → FAIL; implement; PASS.
- [ ] **Step 2: `e2e/dock.mjs`:** all 7 panels in the default; sash resize survives relaunch (±2 px); `dock-working` set to `{`, to a layout without program, and to one with a `ghost` panel → relaunch shows a usable layout, Program present, no ghost; only legacy `panel-layout`/`panel-tab=info` seeded → Decks width matches, Notes active; window resize alone leaves `__dock.source().modified === false`.
- [ ] **Step 3:** `package.json` `test:e2e:dock`; append to `test:e2e:all`. Run `dock` → PASS.
- [ ] **Step 4: Commit** `feat(dock): save, restore and repair the layout`.

**Done when:** `dock` passes.

### Task 7 **[UI]**: View menu with Panels and Reset layout

**Files:** Create `components/ViewMenu.tsx`. Modify `components/Header.tsx` (render before `<ClickerChip />`'s neighbour `<OutputMenu>`), `App.tsx`, `components/menuNav.ts` (+test), `styles/app.css`, `e2e/dock.mjs`, `e2e/layout.mjs`.

**Interfaces:**
- `ViewMenu(p: { open: ReadonlySet<PanelId>; onChoosePanel(id): void; sourceName: string; onReset(): void })`. Task 11 adds the Layouts section and its props.
- `menuItems()` must also include `[role="menuitemcheckbox"]:not(:disabled)`.

Behaviour: icon-only 32px header chip at every width (the header is full at 1024), accessible name `View`, tooltip `View: <layout name>`. Popover `role="menu"`, `data-no-shortcuts`, arrows/Home/End via `onMenuKeyDown`, Enter/Space activates, Escape returns focus to the trigger, outside click closes; the mouse press on the trigger leaves no focus behind (as `ClickerChip`). **Panels**: one `menuitemcheckbox` per panel; Program checked and `aria-disabled`. Closed → `openPanel` at `placementFor`; open → `setActive()` (never closes). **Reset layout** (last): opens a confirm "Reset the layout? Pop-out windows close and panels return to where this layout puts them." (Cancel / Reset), then applies the current source layout.

- [ ] **Step 1:** `menuNav.test.ts` case for checkbox items is DOM-bound, so assert in e2e. Add to `dock.mjs` (FAIL first): 7 checked rows; close Notes tab → unchecked; choose → back in the Deck settings group; choose again → still one, active; Program row does nothing; Program has no close control; dragging Program's tab changes nothing; drag the Slide strip tab into the Up next group, relaunch, still there; Reset → confirm → source layout, and with a deck on air and HOLD/Frozen the `PPT_OUTPUT_DUMP` state is identical before and after; keyboard-only pass of the whole menu with the Program position unchanged.
- [ ] **Step 2:** Implement. **Step 3:** `npm run typecheck && npx vitest run`; `dock`, then `layout` (header fits at 1024: no overflow).
- [ ] **Step 4: Commit** `feat(dock): View menu and Reset layout`.

**Done when:** both suites pass.

---

## Phase 3: pop-out

### Task 8: Main side: window-open handler, display clamp, throttling

**Files:** Create `src/main/popout-policy.ts` (+test). Modify `src/main/index.ts` `createWindow` (~1892-1925).

**Interfaces:**
- `Box { x; y; width; height }`; `isPopoutUrl(url, devUrl): boolean` (only `app://bridgecast/popout.html`, dev `<origin>/popout.html`); `parseWindowFeatures(features): Partial<Box>` (dockview sends `top=…,left=…,width=…,height=…`); `clampToDisplays(box, workAreas, primary): Box`; `POPOUT_MIN = { width: 240, height: 160 }`; `popoutWindowOptions(features, workAreas, primary): BrowserWindowConstructorOptions` — clamped box, min size, `autoHideMenuBar`, `title: 'Bridgecast'`, `backgroundColor: '#13141b'`, `webPreferences { sandbox: false, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false }`, no `preload`.

Operator `webPreferences` gains `backgroundThrottling: false` (none today). Handler: pop-out URL → allow with those options; http(s) → `shell.openExternal` + deny; else deny. On `did-create-window`: child denies `window.open` and prevents `will-navigate`.

- [ ] **Step 1: Failing tests:** URL true/false table (`?x=1` ok; `index.html`, other host, `file:`, `javascript:`, dev URL without `devUrl` → false); features parsing incl. non-numbers dropped; clamp: inside unchanged; fully off → centred on primary; on a present second display unchanged; partly off → shifted inside; bigger than the work area → shrunk; only 20 px visible (threshold 100×60) → centred on primary; options carry the four web preferences and no preload.
- [ ] **Step 2:** FAIL → implement → PASS.
- [ ] **Step 3:** `npm run typecheck`; `app-scheme`, `smoke`, `web` one by one.
- [ ] **Step 4: Commit** `feat(popout): window-open handler, display clamp, unthrottled operator window`.

**Done when:** tests and the three suites pass.

### Task 9 **[UI]**: Per-window listeners and key rules

**Files:**
- Create: `operator-windows.ts` (+test), `dock/window-safety.test.ts`
- Modify: `main.tsx` (focus-ring block ~35-60), `App.tsx` (shortcut effect ~424-451), `components/{Program (~320-336), OffAirButton, OutputMenu, ViewMenu, EventTabs, DeckSound, DeckSettings, Library (~226, ~833, ~900), LiveDeckSound, AddWebDialog, EventCanvasDialog, Segmented, ZoomControls, menuNav.ts}`, `use-web-interact.ts`, `use-monitor-zoom.ts`, `use-instant-zoom.ts`

**Interfaces:**
- `createWindowRegistry<W>(): { add(w): () => void; each(cb: (w) => void | (() => void)): () => void }` (callback runs for current and later windows; cleanup on removal or dispose)
- `operatorWindows`; `listenOperatorWindows(type, fn, opts?): () => void`; `installFocusRing(win): () => void`
- `tabKeyPolicy(key: string, tabIsProgram: boolean, mod: boolean): 'block' | 'contain' | 'pass'`

Rules:
- Shortcuts: one `listenOperatorWindows('keydown', onKey)`; read focus via `(e.target as Node).ownerDocument.activeElement`. A key from a pop-out does nothing while the main document has `.modal-scrim` or `dialog[open]`. Off air question, Output popover and View menu use `listenOperatorWindows(..., true)` so they own keys in every window.
- Dockview tabs: dockview handles arrows/Home/End/Enter/Space/Delete on a focused tab without stopping propagation. `tabKeyPolicy`: Delete/Backspace on Program → `block` (capture phase, before dockview, or Program closes); arrows Left/Right, Home, End, Enter, Space on a keyboard-focused tab → `contain` (stop after dockview, so no Next); PageUp/PageDown, letters, anything with modifiers → `pass`. Install per window on the dock root. After a mouse click on a tab, blur it, so the next Space or clicker arrow is Next.
- Panel code uses the element's `ownerDocument` / `defaultView` (listeners, `activeElement`, `querySelector`, `innerWidth/Height`, `requestAnimationFrame`). Dialogs and popovers portal into `anchor.ownerDocument.body`; `inert` applies to that document's root. `DropOverlay` stays main-window only.
- Modal dialogs opened from a pop-out are `data-no-shortcuts`, as today.

- [ ] **Step 1: Failing tests:** registry with fake targets (existing and later windows, cleanup once, disposer); `listenOperatorWindows` same function and capture flag on two windows, both removed; `tabKeyPolicy` table; `window-safety.test.ts` reads the sources of the panel-reachable files (`components/{Library,Strip,DeckSettings,DeckSound,Controls,UpNext,DeckPanel,NotesPanel,AudioMixer,MixerFader,ZoneMeter,VolumeSlider,AddWebDialog,EventCanvasDialog,CanvasPicker,Segmented,Switch,SectionRow,StatusTag,Slide,SlideLayers}.tsx`, `menuNav.ts`) and fails on global `document.(activeElement|querySelector…|getElementById|body|addEventListener)`, bare `addEventListener(`, `innerWidth|innerHeight`, `window.` other than `api`/`devicePixelRatio`, unless the line has `// main-window-only: <reason>`.
- [ ] **Step 2:** FAIL (lists offenders) → implement → `npx vitest run` PASS.
- [ ] **Step 3:** `npm run typecheck`; one by one `smoke`, `clicker`, `layout`, `mixer`, `tour`, `web` (main-window behaviour unchanged).
- [ ] **Step 4: Commit** `refactor(dock): per-window listeners and tab key rules`.

**Done when:** guard test clean and suites pass.

### Task 10 **[UI]**: Pop-out with header buttons, dock back, recovery

**Files:** Create `dock/HeaderActions.tsx`, `dock/popout-window.ts`, `e2e/popout.mjs`. Modify `DockArea.tsx`, `dock.css`, `package.json`.

**Interfaces:**
- `mirrorRootState(from: Document, to: Document): () => void` — copies `data-theme`, `data-accent`, `data-reduce-motion`, inline custom properties; follows changes with a `MutationObserver`.
- `HeaderActions` = `rightHeaderActionsComponent`, acting on the group's active panel. Buttons: main window **Pop out** and **Close**; pop-out **Dock back** and **Close**; none for Program's group.

Button rules: real `<button type="button">`, always visible, Phosphor icons per DESIGN.md, `aria-label` and `title` both `Pop out <panel title>` / `Dock back <panel title>` / `Close <panel title>`, visible focus ring, in the Tab order. `onKeyDown` stops propagation of Enter and Space only (so they activate the button and never reach the shortcuts; other clicker keys still work). `onMouseDown` prevents default (a click leaves no focus behind).

Actions: Pop out = `api.addPopoutGroup(panel, { popoutUrl: '/popout.html' })` after recording the panel's origin group and index. Dock back: sole panel in its pop-out window → close that window (dockview returns it to its origin); otherwise `panel.api.moveTo({ group, index })` into the origin if it still exists, else the `placementFor` place. Close = `panel.api.close()`.

Events: `onDidAddPopoutGroup(e)` → `operatorWindows.add(e.window)`, `mirrorRootState`, tab-key guard, `e.window.focus()`; `onWillClosePopoutWindow` → dispose them; `onDidOpenPopoutWindowFail` → panel stays, note "Could not open the pop-out window. The panel stays where it is." (existing `SaveNote`).

- [ ] **Step 1: `e2e/popout.mjs`** (FAIL first; `app.waitForEvent('window')`):
  - Buttons present with the exact names on every non-Program group, none on Program; visible without hover; Tab reaches them; Enter and Space on Pop out/Close act and the Program position does not change.
  - Keyboard: focused dockview tab + ArrowRight/Space does not step the Program; Delete on the Program tab keeps Program; after a mouse click on a tab, Space steps.
  - Pop out Up next: URL `app://bridgecast/popout.html`, `next-card` inside, theme mirrors a toggle, `window.api` absent or refused.
  - Real key presses in the pop-out (Right, Space, `b`, `f`, `k`): one step per press, Program reacts. With the Off air question, Output popover, View menu and Settings dialog open in main: pop-out keys do nothing.
  - Pop out Decks: context menu and Add web dialog appear in the pop-out and close on outside click there; Space typed in a rename field types.
  - Pop out Audio: faders work; with a tone playing the meter changes while the main window is minimised (xvfb without a window manager: `hide()`, log it); master volume and `OutputAudio` gain unchanged by pop-out and dock back. Up next in a pop-out also keeps updating while minimised.
  - Dock back returns the panel to its origin group; with the origin gone, to its default place. Closing the OS window docks it back.
  - Quit and relaunch with Notes popped out: pop-out reopens, no user gesture. Rewrite its position to `left: 12000, top: 9000`: bounds end up inside the primary work area.
  - `window.open = () => null` then Pop out → notice, panel docked. Reset with a pop-out open closes it. Layout stays modified after moving a pop-out window.
- [ ] **Step 2:** Implement. **Step 3:** `package.json` `test:e2e:popout`; append to `test:e2e:all`.
- [ ] **Step 4: Verify** `npm run typecheck && npx vitest run`; `popout`, then `dock`, `smoke`, `mixer`, `clicker`.
- [ ] **Step 5: Commit** `feat(popout): header buttons, dock back and recovery`.

**Done when:** suites pass.

---

## Phase 4: layouts

### Task 11 **[UI]**: Switching, saved layouts and the View menu section

**Files:** Create `components/LayoutDialog.tsx`, `e2e/layouts.mjs`. Modify `components/ViewMenu.tsx`, `Header.tsx`, `App.tsx`, `styles/app.css`, `package.json`.

**Interfaces:**
- Consumes Task 3 `PRESETS`/`presetLayout`/`repairLayout`, Task 4 store, Task 6 `DockHandle.apply/source/setSource`.
- `ViewMenu` gains `layouts: { items: { id; name; kind: 'preset'|'saved'; broken: boolean }[]; activeId: string; modified: boolean; readOnly: boolean }`, `onSwitch(id)`, `onSaveAs()`, `onSaveChanges()`, `onRename()`, `onDelete(id)`.
- `LayoutDialog(p: { kind: 'name'|'confirm'; title; message?; initial?; confirmLabel; extraLabel?; error?; onConfirm(name?); onExtra?(); onCancel() })` — house modal pattern of `AddWebDialog` (scrim, focus trap, `inert` root, Escape cancels, `data-no-shortcuts`, focus returns to the View button).

Behaviour:
- Menu order: **Layouts** (`menuitemradio`: presets, then saved; active checked, label gets ` (modified)`), `Save current layout as...`, `Save changes` (saved source and modified, else disabled), `Rename...`, `Delete...` (saved source only), **Panels**, `Reset layout`.
- Switch: target = preset (`presetLayout` for the current window size) or saved (`repairLayout`). Modified → dialog "Save the changes to this layout?" with `Save as...` / `Discard` / `Cancel`; Save as continues to the target after saving, cancelling it aborts the switch. Choosing the active layout does nothing. Then `apply` (closes pop-outs the target lacks, opens its own; off-display rule is Task 8's) and `setSource`.
- Save as: new entry from `api.toJSON()`, becomes the source. Save changes: `update` and rebaseline. Rename: name rules inline. Delete: confirm "Delete the layout <name>?"; deleting the active one keeps the screen and makes Default the source (shows modified).
- Broken saved layout: row label `<name> (broken)`; choosing it offers only deletion.
- Reset re-applies the saved/preset source (Task 7's confirm).
- `readOnly` store (written by a newer version): saving actions disabled with tooltip `Saved layouts were made by a newer version.` Storage write failure → `SaveNote` "Could not save the layout."

- [ ] **Step 1: `e2e/layouts.mjs`** (FAIL first): switch Default → Audio → Compact → Default (Audio panel beside Program; Compact at 1024×640 has no clipped header or transport controls); with a deck on air plus HOLD/Frozen and sound, the dump state and gain are identical across every switch, save, delete and Reset, and `Program`'s DOM node is the same element (not remounted); modify → `(modified)` → switching shows the three choices, each behaving as specified; Save as (name errors for blank, 41 chars, `default`, duplicate case), rename, Save changes, delete; saved layout with a pop-out: switching away closes the window, switching back reopens it at its position; Reset returns a saved layout to its saved form; relaunch keeps layouts, source and modified state; seeded broken entry shows `(broken)` and can only be deleted; seeded `{version: 2}` is left byte-identical; whole section driven by keyboard only with the Program position unchanged.
- [ ] **Step 2:** Implement. **Step 3:** `package.json` `test:e2e:layouts`; append to `test:e2e:all`.
- [ ] **Step 4: Verify** `npm run typecheck && npx vitest run`; `layouts`, then `dock`, `popout`, `layout`. Visual check of Audio and Compact; arrangements may be adjusted in `panels.ts` (keep their purpose, update tests).
- [ ] **Step 5: Commit** `feat(dock): preset and saved layouts`.

**Done when:** suites pass.

### Task 12: Docs, field checklist, full regression

**Files:** Modify `PRODUCT.md` (panel names ~65, "resizable panels" ~67), `DESIGN.md` (Main, right panel, Layout section ~238-254; header gains the View chip; panel header buttons), `docs/test-checklist.md` (new section, in the file's language, marked not yet run).

- [ ] **Step 1:** Update the three documents to what was built.
- [ ] **Step 2:** Checklist "Dockable layout and pop-out (Windows)": installer loads, theme/accent kept after update; real Space, arrows, `F B K N D` and a physical clicker with focus in a pop-out on a second monitor; minimised main window, pop-out keeps updating and meters move; Audio pop-out changes the real output level; unplug the monitor, restart; HDMI/OMT/NDI unaffected by drag, switch and Reset while on air; closing a pop-out returns the panel; restart reopens pop-outs; file dropped on a pop-out is ignored; macOS: native slide show capture unaffected by a layout switch.
- [ ] **Step 3:** `npm run typecheck && npx vitest run && npm run lint` (only the 8 known errors). Build once, then one at a time: `app-scheme, smoke, network, web, media, web-bridge, native, settings, layout, tour, update, new-event, clicker, mixer, dock, popout, layouts`. Record each result.
- [ ] **Step 4: Commit** `docs: dockable layout`.

**Done when:** every suite passes, or each failure is reported with command and output.

---

## Decisions this plan makes where the spec is silent

- Choosing the already active layout does nothing (Reset discards changes).
- Preset names are reserved.
- Deleting the active saved layout leaves the screen as is, with Default (modified) as source.
- A broken saved layout is deleted by choosing its row.
- The View chip is icon-only at every width.
- Active tab changes do not count as modifying a layout.
- A pop-out key press is ignored while a modal dialog is open in the main window.
