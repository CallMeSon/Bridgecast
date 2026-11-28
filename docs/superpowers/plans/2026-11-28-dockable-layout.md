# Dockable Layout Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Replace the fixed three-column operator console with a dockview layout (drag, group, resize, View menu, saved layout, pop-out windows), loaded over a privileged `app://` scheme in packaged builds.

**Architecture:** Main registers an `app://bridgecast/` scheme that serves `out/renderer` (whitelist plus traversal guard, like `slide-protocol.ts`) and all four renderer windows load from it. The operator renderer hosts `DockviewReact`; every region becomes a panel component that reads App's state from one `ConsoleContext`, so a panel can be rendered into a pop-out document by dockview's portals while state, IPC and audio stay in the operator window. Pure modules (scheme paths, panel registry, layout inspection, saver, display clamp, window registry) carry the unit tests; drag, View, pop-out, minimise and restart are proven by e2e.

**Tech Stack:** Electron 45, React 19, TypeScript, electron-vite, `dockview-react` 8.10.0 (exact), Vitest (node, no jsdom), Playwright driving Electron.

**Spec:** `docs/superpowers/specs/2026-11-28-dockable-layout-design.md` (source of truth, includes the spike result). The Audio Mixer component comes from `docs/superpowers/plans/2026-11-28-audio-mixer.md` (written in parallel); Task 10 assumes `AudioMixer` exists and sits as an "Audio" tab in the right panel.

## Global Constraints

- `dockview-react` pinned exactly `8.10.0` (`npm install --save-exact dockview-react@8.10.0`; `npm ls dockview-core` must also say 8.10.0). No hand-built docking.
- Dark palette is pinned (Tuning B: `--bg #13141b`, `--panel #1c1d27`, `--raised #272936`, `--text #e4e6ee`; `PANEL.dark` in `appearance.ts` equals `--panel`). Map the dockview theme to existing tokens; do not retune, restore or add palette values.
- Spike result: `file://` pop-out is refused by dockview (`url-refused`); a privileged `standard`+`secure` scheme works only if `setWindowOpenHandler` returns `allow` with `overrideBrowserWindowOptions.webPreferences { sandbox: false, contextIsolation: true }`.
- Program is locked in the main window: no close, no pop-out, no drag out, no drops into its group.
- Every key that works with focus in the main window works with focus in a pop-out (all of `keyToAction` plus component handlers). Text inputs and `data-no-shortcuts` hosts keep their own keys.
- The pop-out document never calls IPC, creates no `AudioContext`, plays no media. No new window role. `isAppPageUrl` keeps refusing `popout.html`.
- Panels use dockview `renderer: 'always'` (stay mounted).
- A layout change never touches Program state, HOLD or what is on air. A broken or old saved layout falls back to the default.
- Packaged: `backgroundThrottling: false` on the operator window.
- Tests: Vitest node env, no jsdom; logic lives in plain `.ts`. Prettier: no semicolons, single quotes, width 100. No new lint errors (8 known). User-facing copy English.
- Windows and Linux packaged builds: `app.isPackaged` loads over `app://`; dev keeps `ELECTRON_RENDERER_URL`.
- UI tasks (4, 6, 9): implementer loads the `impeccable` skill, follows `DESIGN.md` / `PRODUCT.md`.
- Check Context7 (`/dockview/dockview`, `/electron/electron`) before using dockview or Electron APIs named here; names below were confirmed there except where a step says "verify".
- Commits: `git -c user.name="Gerson Sebastian" -c user.email="sebastiangerson24@gmail.com" commit ...`; no Claude attribution; stage only own files; never commit `dist/`, `out/`, native output, `.superpowers/`. Branch `feat/audio-mixer-layout` stays checked out.

## Review Focus

1. Saved layout is corrupt, from another version, has unknown panel ids, or has Program missing or inside a pop-out: operator gets the default layout, never a blank window (Task 3 `inspectLayout` tests, Task 5 e2e).
2. App quits (or main window closes) with pop-outs open: dockview docks them back during teardown; that must not overwrite the saved layout, or pop-outs are lost at next start (Task 5 saver `freeze`, Task 9 restart e2e).
3. A pop-out was on a monitor that is unplugged: it opens on the primary display, fully on screen (Task 7 `clampToDisplays` tests, Task 9 e2e).
4. Focus in a pop-out while a main-window modal state is open (Off air question, output menu, Interact capture, update button): keys must not fire stray Next/Black (Task 8 tests).
5. Menus, popovers and dialogs opened from a popped-out panel (deck row menu, Add web, deck sound, canvas dialog) appear in the pop-out, not the main window, and close on outside click there (Task 8 static guard, Task 9 e2e).
6. Existing users' localStorage (theme, accent, tour done, home prefs) survives the `file://` to `app://` origin change once, and a later change is not overwritten by a second start (Task 1 tests, e2e).

## File Structure

- Create `src/main/app-protocol.ts` (+test): scheme constants, `appUrl`, `resolveAppRequest`, `appMime`. Pure.
- Create `src/main/renderer-load.ts`: `loadRenderer(win, hash)` used by all four windows.
- Create `src/main/legacy-storage.ts` (+test): `LEGACY_KEYS`, `pickLegacyKeys`, `migrateLocalStorage`.
- Create `src/main/popout-policy.ts` (+test): `isPopoutUrl`, `parseWindowFeatures`, `clampToDisplays`, `popoutWindowOptions`.
- Create `src/renderer/popout.html` and modify `electron.vite.config.ts` (second renderer input) in Task 1.
- Create `src/renderer/src/dock/panels.ts` (+test): registry, default placements, `inspectLayout`. Pure.
- Create `src/renderer/src/dock/layout-saver.ts` (+test): debounce, flush, freeze. Pure.
- Create `src/renderer/src/dock/ConsoleContext.tsx`, `DockArea.tsx`, `panel-components.tsx`, `HeaderActions.tsx`, `popout-window.ts`.
- Create `src/renderer/src/operator-windows.ts` (+test): registry of operator windows. Pure.
- Create `src/renderer/src/components/{UpNext,DeckPanel,NotesPanel,ViewMenu}.tsx`, `src/renderer/src/styles/dock.css`.
- Delete (Task 4/5): `components/NextPanel.tsx`, `components/PanelSection.tsx`, `components/Splitters.tsx`, `panel-sections.ts`, `panel-sections.test.ts`. `layout.ts` stays (its `parseStored` / `resolveLayout` map old sizes to the default layout); its splitter-only exports become unused and are left.
- Modify `src/main/index.ts`, `display-output.ts`, `net-output.ts`, `web/prepare-window.ts`, `web/host-rules.ts`, `permissions.ts`, `App.tsx`, `main.tsx`, `Header.tsx`, `Program.tsx`, `OffAirButton.tsx`, `OutputMenu.tsx`, `EventTabs.tsx`, `Library.tsx`, `DeckSound.tsx`, `AddWebDialog.tsx`, `EventCanvasDialog.tsx`, `styles/app.css`, `app-tour.ts`, existing e2e files, `package.json`, `docs/test-checklist.md`.
- Create e2e: `e2e/app-scheme.mjs`, `e2e/dock.mjs`, `e2e/popout.mjs`, `e2e/fixtures/seed-file-ls.cjs`.

---

## Phase 1: app:// scheme

### Task 1: `app://` scheme serves the renderer to all four windows

**Files:**
- Create: `src/main/app-protocol.ts`, `src/main/app-protocol.test.ts`, `src/main/renderer-load.ts`, `src/main/legacy-storage.ts`, `src/main/legacy-storage.test.ts`, `e2e/app-scheme.mjs`, `e2e/fixtures/seed-file-ls.cjs`, `src/renderer/popout.html`
- Modify: `electron.vite.config.ts`, `src/main/index.ts` (scheme registration 196-208; slide handler 359-398 and `videoResponse` comment 322-327; `fromAppWindow` 262-269; `createWindow` 1787-1836; `whenReady` 1870-1881), `src/main/display-output.ts:324-328`, `src/main/net-output.ts:93-97`, `src/main/web/prepare-window.ts:159-164`, `src/main/web/host-rules.ts:58-76` (+ `host-rules.test.ts:120-135`), `src/main/permissions.ts:11-19` (+ `permissions.test.ts`), `package.json`

**Interfaces:**
- Produces (`app-protocol.ts`):
  - `export const APP_SCHEME = 'app'`, `APP_HOST = 'bridgecast'`, `APP_ORIGIN = 'app://bridgecast'`
  - `export function appUrl(file: string, hash?: string): string` -> `app://bridgecast/<file>#<hash>` (hash without leading `#`)
  - `export function resolveAppRequest(url: string, root: string): { file: string } | { status: 400 | 403 | 404 }`
  - `export function appMime(file: string): string | null`
- Produces (`renderer-load.ts`): `export function loadRenderer(win: BrowserWindow, hash: string, page?: 'index.html' | 'popout.html'): Promise<void>`: dev (`is.dev && ELECTRON_RENDERER_URL`) -> `loadURL(devUrl + (page === 'popout.html' ? '/popout.html' : '') + '#' + hash)`; else `loadURL(appUrl(page, hash))`. `hash` is the existing value (`/output`, `/output?role=omt`, `/prepare?deck=..`, `/?skipHome=1`, or `''`).
- Produces (`legacy-storage.ts`): `export const LEGACY_KEYS: readonly string[]`; `export function pickLegacyKeys(all: Record<string, unknown>): Record<string, string>`; `export function migrateLocalStorage(userData: string, rendererDir: string): Promise<void>`.
- Produces (`permissions.ts`): `isOwnOrigin` also true for origin `app://bridgecast`; `host-rules.ts` `isAppPageUrl(url, app)` also true for `app://bridgecast/index.html` (any hash/query), false for `app://bridgecast/popout.html`, other hosts and other paths.

Decisions: (a) all four windows move to `app://` (none depends on `file:` any more; `grab-poster.ts` keeps `file://` for its own isolated window). (b) localStorage carry-over is done by main once: a hidden window on `file://<out/renderer>/popout.html` (blank page, legacy origin) reads whitelisted keys, a hidden window on `app://bridgecast/popout.html` writes them, marker file `<userData>/ls-migrated` stops a second run. Dev server runs are not migrated. (c) the spec's "`corsEnabled` or `Access-Control-Allow-Origin`" is already half done: `slide` has `corsEnabled: true` and video responses send `access-control-allow-origin: *`, but image/PDF/thumb responses (index.ts ~382-390) do not, and pdf.js fetches `source.pdf` cross-origin from `app://`. Add the header to every slide response, with the app origin only (not `*`; see Step 5).

- [ ] **Step 1: Write failing tests** in `app-protocol.test.ts`:
  - `resolveAppRequest('app://bridgecast/index.html', '/r')` -> `{ file: path.join('/r','index.html') }`; `'app://bridgecast/'` and `'app://bridgecast'` -> index.html; `'app://bridgecast/assets/a-1.js?x=1#h'` -> `assets/a-1.js` (query/hash ignored).
  - `'app://bridgecast/../secret.js'`, `'app://bridgecast/%2e%2e/secret.js'`, `'app://bridgecast/assets/..%2f..%2fx.js'`, `'app://bridgecast/a\\..\\b.js'` -> `{ status: 403 }`.
  - wrong host `'app://evil/index.html'`, wrong scheme `'file:///r/index.html'`, userinfo, port -> `{ status: 400 }`.
  - extension not whitelisted (`.exe`, `.ps1`, `.node`, `.asar`, no extension) -> `{ status: 403 }`. Whitelist: `html js mjs css woff woff2 ttf png jpg jpeg svg ico json wasm map`.
  - `appMime('x.mjs') === 'text/javascript'`, `appMime('a.woff2') === 'font/woff2'`, `appMime('a.exe') === null`.
  - `appUrl('index.html', '/output?role=omt') === 'app://bridgecast/index.html#/output?role=omt'`; `appUrl('popout.html') === 'app://bridgecast/popout.html'`.
  In `legacy-storage.test.ts`: `pickLegacyKeys` keeps exactly `theme, accent, accent-custom, reduce-motion, app-tour, home-view, home-guide, prepare-view, panel-layout, panel-tab, panel-open` with string values, drops other keys and non-string values. In `host-rules.test.ts` / `permissions.test.ts` add the `app://bridgecast` cases above (and `isOwnOrigin('app://other')` false).
- [ ] **Step 2:** Run `npx vitest run src/main/app-protocol.test.ts src/main/legacy-storage.test.ts src/main/web/host-rules.test.ts src/main/permissions.test.ts`. Expected: FAIL (missing modules / assertions).
- [ ] **Step 3:** Implement the pure functions above. Decode the path once (`decodeURIComponent` in try/catch -> 400), reject any `..`, backslash or NUL segment, then `isInside(root, file)` from `slide-protocol.ts` as the second guard.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5: Wire main.** In `index.ts`: add `{ scheme: 'app', privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true } }` to `registerSchemesAsPrivileged` (before `ready`; `stream` for `<video>` is not needed on `app` but harmless; drop it if unused). In `whenReady`, before any window: `protocol.handle('app', (req) => ...)` using `resolveAppRequest(req.url, join(__dirname, '../renderer'))`, then `net.fetch(pathToFileURL(file).toString())` with `content-type` from `appMime` and `cache-control: no-store`; non-file result -> `new Response(<status text>, { status })`. Then `await migrateLocalStorage(app.getPath('userData'), join(__dirname,'../renderer'))` (skipped when `is.dev && ELECTRON_RENDERER_URL`), then the rest of startup. Replace the four `loadFile`/`loadURL` branches with `loadRenderer`. Update `fromAppWindow` (262-269) to pass the app origin through `isAppPageUrl`; update `isAppPageUrl` and `isOwnOrigin` as specified. Add `access-control-allow-origin` to the slide image/PDF/thumb `Response` headers, set to the requesting window's own app origin only (`app://bridgecast`, or the dev server origin in dev), never `*`: deck files must not be readable by a web deck page. Echo the request `Origin` only when it is one of those two, otherwise send no header. Unit test the origin pick as a pure function and update the comment at 325 (origins: `app://bridgecast`, dev http origin). Do not touch the `will-navigate` guard.
- [ ] **Step 6: Blank page and carry-over fixture.** Create `src/renderer/popout.html` (bare page: `<div id="root"></div>`, same CSP meta as `index.html`, no script) and add `build.rollupOptions.input: { index: resolve('src/renderer/index.html'), popout: resolve('src/renderer/popout.html') }` to the renderer block of `electron.vite.config.ts` (Task 7 reuses this page for pop-outs); confirm `out/renderer/popout.html` after `electron-vite build`. `migrateLocalStorage` uses it as the blank page on both origins. `e2e/fixtures/seed-file-ls.cjs` is an Electron main script: sets `userData` from `PPT_SHARE_USER_DATA`, opens a hidden `BrowserWindow`, `loadFile(out/renderer/popout.html)` (file origin), writes `theme=light`, `app-tour=done`, `home-guide=hidden` into localStorage, waits for flush, `app.quit()`.
- [ ] **Step 7: `e2e/app-scheme.mjs`** (Playwright, `linuxArgs`, temp `PPT_SHARE_USER_DATA`, `PPT_SKIP_HOME`/`PPT_SKIP_TOUR`). Target: `PPT_E2E_EXE` env if set (packaged run), else `args: [root]`. Checks (`check(cond,msg)` style of `e2e/packaged.mjs`): `win.url()` starts with `app://bridgecast/index.html`; `.app` renders; `document.fonts` has a loaded face; no console error containing `Refused` / `CORS`; import `fixtures/sample.pdf` and the first slide thumbnail (`slide://` image) loads (`naturalWidth > 0`); PDF page renders in the output path (reuse the check pattern of `e2e/media.mjs` for a vector PDF and `<video crossorigin>`); the HDMI output window URL (`app.windows()` after enabling HDMI like `smoke.mjs`) and the OMT window start with `app://bridgecast/index.html#/output`; Prepare window of a web deck starts with `app://bridgecast/index.html#/prepare`; `fetch('app://bridgecast/../x')` from the page is 4xx; with the seed fixture run first, `localStorage.theme === 'light'` and `document.documentElement.dataset.theme === 'light'`; set `theme=dark` in page, relaunch with seed fixture state untouched: stays `dark` (marker stops the second copy).
- [ ] **Step 8: package.json scripts:** `"test:e2e:app-scheme": "electron-vite build && node e2e/app-scheme.mjs"`, `"test:e2e:packaged-scheme": "npm run build:unpack && PPT_E2E_EXE=dist/linux-unpacked/bridgecast node e2e/app-scheme.mjs"` (Windows packaged check is the checklist line, `e2e/packaged.mjs` already launches `dist/win-unpacked`). Add `node e2e/app-scheme.mjs` to `test:e2e:all`.
- [ ] **Step 9: Verify.** `npm run typecheck && npx vitest run && xvfb-run -a -s '-screen 0 2560x1440x24' npm run test:e2e:app-scheme`, then the whole existing suite `npm run test:e2e:all` (all suites now run on `app://`, which is the proof for video, PDF, web snapshots, worklets and OMT/NDI windows). Then the packaged proof on Linux: `xvfb-run -a -s '-screen 0 2560x1440x24' npm run test:e2e:packaged-scheme` (asserts `app.isPackaged === true`, asar read through `net.fetch`, worklets and PDF worker under the scheme). Expected: every `ok -`, no `FAIL`/`ASSERT`.
- [ ] **Step 10: Commit** `git add src/main/app-protocol* src/main/renderer-load.ts src/main/legacy-storage* src/main/index.ts src/main/display-output.ts src/main/net-output.ts src/main/web src/main/permissions* e2e/app-scheme.mjs e2e/fixtures src/renderer/popout.html electron.vite.config.ts package.json && git -c user.name="Gerson Sebastian" -c user.email="sebastiangerson24@gmail.com" commit -m "feat(app): load the renderer over a privileged app:// scheme"`.

---

## Phase 2: dockview

### Task 2: Install dockview and capture real layout JSON fixtures

**Files:**
- Modify: `package.json`, `package-lock.json`
- Create: `src/renderer/src/dock/fixtures/default.json`, `src/renderer/src/dock/fixtures/popout.json`, `src/renderer/src/dock/fixtures/README.txt` (one line: how they were produced)

**Interfaces:** Produces the fixtures Task 3 tests read (real `SerializedDockview` shape, so `inspectLayout` is written against the true format, not a guess).

- [ ] **Step 1:** `npm install --save-exact dockview-react@8.10.0`; check `npm ls dockview-core dockview-react` both 8.10.0. Read `node_modules/dockview-core/dist/dockview-core.d.ts` types: `SerializedDockview` (`grid`, `panels`, `activeGroup`, `popoutGroups`), `PopoutGroup`, `PopoutWindowFailure`, `DockviewOptions` (verify the names `defaultRenderer`/per-panel `renderer`, `locked`, `onWillDragPanel`/`onWillDragGroup`, `theme`, `disableFloatingGroups`) and note any that differ from this plan in the commit message.
- [ ] **Step 2:** Throwaway script (not committed) mounts `DockviewReact` in the dev server with the 6 default panels (stub components), calls `api.toJSON()` and writes `default.json`; pops one panel out (`addPopoutGroup`) and writes `popout.json`. Confirm the `box` / position fields under `popoutGroups`.
- [ ] **Step 3: Verify:** `npm run typecheck` passes with `import 'dockview-react'`. Commit `package.json package-lock.json src/renderer/src/dock/fixtures` with `chore(deps): pin dockview-react 8.10.0`.

### Task 3: Panel registry, default layout and layout inspection (pure)

**Files:**
- Create: `src/renderer/src/dock/panels.ts`, `src/renderer/src/dock/panels.test.ts`

**Interfaces:**
- Produces:
  - `export const PANELS: readonly PanelDef[]` where `PanelDef = { id: PanelId; title: string; locked: boolean }`; `export type PanelId = 'program' | 'decks' | 'strip' | 'up-next' | 'deck-settings' | 'notes'` (Task 10 appends `'audio'`). Titles: `Program`, `Decks`, `Slide strip`, `Up next`, `Deck settings`, `Notes`. Only `program` is `locked: true`.
  - `export const LAYOUT_KEY = 'dock-layout'`
  - `export interface Placement { id: PanelId; ref?: PanelId; direction?: 'left' | 'right' | 'above' | 'below' | 'within'; width?: number; height?: number }`
  - `export function defaultPlacements(sizes: { left: number; right: number; strip: number }, activeRightTab: 'deck-settings' | 'notes'): Placement[]` (order matters: program, decks left of program with `width: left`, strip below program with `height: strip`, up-next right of program with `width: right`, deck-settings below up-next, notes within deck-settings).
  - `export function placementFor(id: PanelId, open: ReadonlySet<PanelId>, sizes): Placement` default place of a closed panel; when its reference panel is closed, falls back to `{ ref: 'program', direction: 'right' }`.
  - `export type Inspect = { ok: true; unknown: string[] } | { ok: false; reason: 'not-object' | 'no-program' | 'program-in-popout' | 'bad-shape' }`
  - `export function inspectLayout(json: unknown, known: readonly string[]): Inspect`
  - `export function legacySizes(storedPanelLayout: string | null, width: number, height: number): { left: number; right: number; strip: number }` (wraps `parseStored` + `resolveLayout` from `layout.ts`).
  - `export function legacyRightTab(store: KeyValueLike): 'deck-settings' | 'notes'`: reads old `panel-tab` (`info` -> `notes`, anything else -> `deck-settings`).

- [ ] **Step 1: Failing tests** (`panels.test.ts`, fixtures imported with `import default from './fixtures/default.json'`):
  - `PANELS` ids are unique; exactly one locked, `program`.
  - `defaultPlacements({left:288,right:352,strip:176},'deck-settings')` equals the exact array described (assert `[0].id==='program'`, decks `{ref:'program',direction:'left',width:288}`, strip `{ref:'program',direction:'below',height:176}`, up-next `{ref:'program',direction:'right',width:352}`, deck-settings `{ref:'up-next',direction:'below'}`, notes `{ref:'deck-settings',direction:'within'}`); with `'notes'` the same set but the returned `activeRightTab` ordering puts notes last-added so it is active (assert via a helper `activePanelOf(placements)` or an extra `active?: PanelId` field in the result: pick one and test it).
  - `placementFor('notes', new Set(['program','decks']), s)` -> `{ id:'notes', ref:'program', direction:'right' }`.
  - `inspectLayout(defaultFixture, ids)` -> `{ok:true, unknown:[]}`; fixture with an extra panel `ghost` -> `unknown:['ghost']`; fixture without `panels.program` -> `{reason:'no-program'}`; `popoutFixture` modified so `program` sits in a pop-out group -> `program-in-popout`; `inspectLayout(null|'x'|[]|{})` -> `not-object`/`bad-shape`; `popoutFixture` unmodified -> ok.
  - `legacySizes(null, 1440, 900)` -> `{left:288,right:352,strip:176}`; `legacySizes('{"left":320,"right":400,"strip":200}',1440,900)` -> those; `legacySizes('garbage',1440,900)` -> defaults; narrow window (1100) follows `resolveLayout` clamp. `legacyRightTab` cases: `'info'`->`notes`, `'controls'`/`null`/`'output'`->`deck-settings`.
- [ ] **Step 2:** `npx vitest run src/renderer/src/dock/panels.test.ts` -> FAIL.
- [ ] **Step 3:** Implement the module (no DOM, no dockview import; types for the JSON are local `unknown` narrowing).
- [ ] **Step 4:** same command -> PASS.
- [ ] **Step 5: Commit** `feat(dock): panel registry, default layout and layout inspection`.

### Task 4: DockArea replaces the three columns

**Files:**
- Create: `src/renderer/src/dock/ConsoleContext.tsx`, `dock/DockArea.tsx`, `dock/panel-components.tsx`, `dock/HeaderActions.tsx` (close and tab chrome only here), `components/UpNext.tsx`, `components/DeckPanel.tsx`, `components/NotesPanel.tsx`, `styles/dock.css`
- Modify: `App.tsx` (imports 22-36; state 157-165; layout JSX 1317-1463), `main.tsx` (import `./styles/dock.css`, import dockview css), `styles/app.css` (`main` grid 867-871; `.right`/`.left`/`.stage-col` 873-900; media rules 2116-2130, 2738-2740; splitter and overlay positions 2680-2700; strip 2460-2500), `app-tour.ts:4` (import `KeyValueStore` from a new home, e.g. define it in `app-tour.ts`)
- Delete: `components/NextPanel.tsx`, `components/PanelSection.tsx`, `components/Splitters.tsx`, `panel-sections.ts`, `panel-sections.test.ts`
- Modify e2e: `e2e/smoke.mjs` (2825, 2840 `aside.right .ptl`; 2935-3015 splitter block), `e2e/layout.mjs` (137, 174-188, 400-431)

**Interfaces:**
- Consumes: Task 3 `PANELS`, `defaultPlacements`, `placementFor`, `legacySizes`, `legacyRightTab`, `PanelId`.
- Produces:
  - `ConsoleContext.tsx`: `export interface ConsoleProps { library: React.ComponentProps<typeof Library>; program: React.ComponentProps<typeof Program>; stageNotices: React.ReactNode; strip: React.ComponentProps<typeof Strip>; upNext: { decks; sections; state; webStatuses; versions; onAction; navigation: React.ReactNode }; deckPanel: { state: ProgramState; onAction(a: Action): void; deckSettings: React.ReactNode }; notes: { deck: DeckMeta | null; state: ProgramState; decks: DeckMeta[]; sections: SectionMeta[] } }`; `export const ConsoleContext`; `export function useConsole(): ConsoleProps`.
  - `DockArea.tsx`: `export interface DockHandle { openPanel(id: PanelId): void; closePanel(id: PanelId): void; resetLayout(): void; api(): DockviewApi | null }`; `export function DockArea(props: { handleRef: React.RefObject<DockHandle | null>; onOpenPanels(ids: ReadonlySet<PanelId>): void }): React.JSX.Element`.
  - `panel-components.tsx`: `export const PANEL_COMPONENTS: Record<PanelId, React.FunctionComponent<IDockviewPanelProps>>` and `export const TAB_COMPONENTS` (`locked` tab without close button for Program).
  - `UpNext.tsx` `export function UpNext(p: ConsoleProps['upNext']): React.JSX.Element` renders the Up next / Preview card (NextPanel.tsx lines 51-157 and 196-224 move here unchanged in behavior) plus `navigation`, inside `<aside className="right" data-testid="right-panel" aria-label="Up next">` so `.ptl`, `.next-card` and the `.right` container-query CSS keep matching. `DeckPanel.tsx` = Transition `Segmented` + "Continue to next deck" `Switch` (ids `auto-advance*` kept) + `deckSettings`, wrapped in `div.right` for the same CSS. `NotesPanel.tsx` = the `.notes` paragraph (same notes rule as NextPanel lines 52-54), wrapper `div.right`.

Notes for the implementer: the old `PanelSection` header/summary chrome is gone (dockview tab is the title); keep the `testid`s `notes-section`, `transition-section`, `deck-settings-section` on the new roots so smoke checks keep working. `<section className="stage-col">` (Program panel body: `ActionError`, `OrphanDecksWarning`, `HoldWarning`, native/pending/capture banners, `Program`) and `<footer>` (Strip) keep their class names and testids; they move into the Program and Strip panel components via `ConsoleContext`. `Library` keeps `.left`. `SaveNote`, `DropOverlay`, `WebPrecapture`, dialogs and `Home` stay in App outside the dock; `.app[data-view='home'] > main` still hides the dock area (keep `main` as the dock host and never unmount it, so panel state survives Home). Dockview runs with `renderer: 'always'` on every panel (verify whether the per-panel `renderer` or `defaultRenderer` option is the real name from Task 2), `disableFloatingGroups: true`, Program group `locked: 'no-drop-target'`, a Program tab with no close button, and `onWillDragPanel`/`onWillDragGroup` (verify names) calling `preventDefault()` for `program`. Initial panel sizes come from `defaultPlacements(legacySizes(localStorage.getItem('panel-layout'), innerWidth, innerHeight), legacyRightTab(localStorage))`; set `minimumWidth` 200 and `minimumHeight` 120 per panel from the old `SIDE_MIN`/`STRIP_MIN`. Theme: class `dockview-theme-bridgecast` in `dock.css` redefines the `--dv-*` variables listed in `node_modules/dockview-core/dist/styles/dockview.css` from existing tokens (`--bg`, `--panel`, `--raised`, `--line`, `--text`, `--accent`), both themes via the existing `[data-theme]` selectors; sash/tab heights follow `DESIGN.md` control heights. Remove the old `--left-w`, `--right-w`, `--strip-h` rules and the splitter overlay CSS; the strip's thumbnail width formula (`app.css` ~2500) must read its own panel height, not `--strip-h` (use a container query on the strip panel or a `ResizeObserver` writing `--strip-h` on `footer`; pick one and keep the 176px default look).

- [ ] **Step 0:** `git grep -n AudioMixer src`. If it exists (audio plan landed first), also do Task 10 steps 1-3 inside this task so the Audio tab does not vanish; Task 10 then only runs its e2e.
- [ ] **Step 1: Failing test** `src/renderer/src/dock/panels.test.ts` (extend): every `PANELS` id has an entry in `PANEL_COMPONENTS` is a type-level guarantee (`satisfies Record<PanelId, ...>`), so instead add `panel-components.test.ts` asserting `Object.keys(PANEL_COMPONENTS).sort()` equals `PANELS.map(p=>p.id).sort()` and `TAB_COMPONENTS.locked` exists. Run `npx vitest run src/renderer/src/dock` -> FAIL.
- [ ] **Step 2:** Implement `ConsoleContext`, the three split components (extract, do not rewrite), `panel-components.tsx`, `DockArea.tsx` (creates panels from `defaultPlacements` in `onReady`; layout load/save arrives in Task 5), `dock.css`.
- [ ] **Step 3:** App wiring: build one `ConsoleProps` object per render and wrap the dock in `ConsoleContext.Provider` (context crosses dockview's portals, verify in the dev app); replace `<main>...</main>` with `<main><DockArea .../></main>`; drop `panelTab`/`openSections` state, `Splitters`, `NextPanel`. Delete the five files. `app-tour.ts` keeps its own `KeyValueStore` type.
- [ ] **Step 4:** Update the e2e files: in `smoke.mjs` keep `aside.right .ptl` checks (selector still valid), replace the 2935-3015 "Resizable panels" block with a dockview sash drag (`.dv-sash` between Decks and Program; verify the class name in the installed CSS) asserting Decks widens and Program narrows, plus keyboard-free reset is gone (remove the `splitter-*` checks and the `.splitter` focus check); in `layout.mjs` replace the `splitter-left` phase (400-431) with the sash drag at the same sizes and drop `panelTab` (188) from the snapshot (Controls/Info tabs are now dockview tabs: read the active tab title from `.dv-tab.dv-active-tab` for the group holding `deck-settings`).
- [ ] **Step 5: Verify:** `npm run typecheck && npx vitest run`, then `xvfb-run -a -s '-screen 0 2640x1520x24' npm run test:e2e && npm run test:e2e:layout` -> all `ok`. Manually (or via screenshot in e2e) confirm the default layout looks like today's three columns.
- [ ] **Step 6: Commit** `feat(dock): console regions become dockview panels`.

### Task 5: Persistence, restore and fallback

**Files:**
- Create: `src/renderer/src/dock/layout-saver.ts`, `layout-saver.test.ts`, `e2e/dock.mjs`
- Modify: `dock/DockArea.tsx`, `App.tsx`/`main.tsx` (expose `?e2e=1` hook), `src/main/index.ts` (`createWindow` adds `e2e=1` to `hashParams` when `PPT_OUTPUT_DUMP`), `package.json`

**Interfaces:**
- Produces (`layout-saver.ts`): `export function createLayoutSaver(opts: { write(json: string): void; delayMs: number; schedule?: (fn: () => void, ms: number) => unknown; cancel?: (h: unknown) => void }): { save(getJson: () => string): void; flush(): void; freeze(): void }` — `save` debounces (last `getJson` wins), `flush` writes the pending one now, `freeze` flushes then ignores every later `save`.
- Consumes: `LAYOUT_KEY`, `inspectLayout`, `defaultPlacements`, `PANELS` (Task 3).
- Test hook: when the hash has `e2e=1`, `window.__dock = DockHandle` (inspection only).

- [ ] **Step 1: Failing tests** (`layout-saver.test.ts`, fake timers via injected `schedule`): three `save` calls within `delayMs` -> one `write` with the last json; `flush()` with nothing pending writes nothing; `flush()` after `save` writes immediately and the later timer does nothing; after `freeze()` a `save` never writes (this is Review Focus 2); `freeze()` with a pending save writes it first.
- [ ] **Step 2:** `npx vitest run src/renderer/src/dock/layout-saver.test.ts` -> FAIL. **Step 3:** implement. **Step 4:** PASS.
- [ ] **Step 5: DockArea:** on ready, read `localStorage[LAYOUT_KEY]` (try/catch), `JSON.parse`, `inspectLayout`; when ok: `api.fromJSON(json)` inside try/catch, then close panels whose id is in `unknown`; on any failure or `ok:false`: `api.clear()` then default placements. Subscribe `onDidLayoutChange` -> `saver.save(() => JSON.stringify(api.toJSON()))` (delay 400 ms). `window.addEventListener('pagehide'/'beforeunload')` -> `saver.flush(); saver.freeze()` so dockview's teardown (which docks pop-outs back) never reaches storage. Also `freeze` on component unmount.
- [ ] **Step 6: `e2e/dock.mjs`** (Playwright, `linuxArgs`, temp userData, hash flag via `PPT_OUTPUT_DUMP`): default layout has all six panels visible; resize via sash, relaunch (same userData), sizes restored within 2 px; corrupt `localStorage['dock-layout']` (`'{'`, then valid JSON with no `program`, then JSON with an extra unknown panel id) -> relaunch gives the default layout every time, Program present, no error banner, and the unknown panel is gone; first start with only legacy `panel-layout`/`panel-tab=info` seeded -> Decks width matches the legacy left size and Notes is the active tab.
- [ ] **Step 7:** package.json `"test:e2e:dock": "electron-vite build && node e2e/dock.mjs"`; add to `test:e2e:all`. Run `xvfb-run -a -s '-screen 0 2560x1440x24' npm run test:e2e:dock` -> all `ok`.
- [ ] **Step 8: Commit** `feat(dock): save, restore and repair the layout`.

### Task 6: View menu and Reset layout

**Files:**
- Create: `src/renderer/src/components/ViewMenu.tsx`
- Modify: `components/Header.tsx` (props 12-48; `<OutputMenu>` neighbour at line 101), `App.tsx` (own `DockHandle` ref, `openPanels` state, pass to Header), `styles/app.css` (menu styles reuse the output-menu popover classes), `e2e/dock.mjs`

**Interfaces:**
- Produces: `export function ViewMenu(p: { open: ReadonlySet<PanelId>; onChoose(id: PanelId): void; onReset(): void }): React.JSX.Element`; rows from `PANELS` with `role="menuitemcheckbox"` and `aria-checked`; Program row is `aria-checked="true"` and `aria-disabled`; last row `Reset layout`. Choosing a closed panel -> `handle.openPanel(id)` (`addPanel` at `placementFor`); choosing an open panel -> focus its group (`panel.api.setActive()`), never closes. Reset opens an inline confirm in the menu (like `OffAirButton`'s question: "Reset the layout? Pop-out windows close and panels return to their default places." with Cancel / Reset), then `handle.resetLayout()` which closes pop-outs (`api.removeGroup`/dock back, verify) and re-applies `defaultPlacements(legacySizes(null,...), 'deck-settings')`; Program state is not dispatched.
- Consumes: `onMenuKeyDown`, `menuItems`, `fitMenuTop` from `components/menuNav.ts`; follow `OutputMenu.tsx` for open/close, Escape and outside-click (use Task 8's `listenOperatorWindows` once it exists; use plain `addEventListener` now and convert in Task 8).

- [ ] **Step 1: Failing e2e first** in `e2e/dock.mjs`: View lists 6 rows, all checked; click Notes tab close -> Notes row unchecked; choose Notes -> reappears next to Deck settings (default place); choose it again while open -> still one Notes panel, tab active; Program row cannot be unchecked (click does nothing, `aria-disabled`); Program tab has no close button; drag Program's tab onto Decks edge -> layout unchanged (Program still alone in its group, `__dock.toJSON()`); real tab drag: drag the Strip tab onto the right edge of Up next group via `locator.dragTo` -> Strip is now in the right column (verify through `toJSON` panel group ids), reload app -> still there; Reset -> confirm -> default layout, Program state unchanged (`program.shown` same before and after, check via the Up next card text and the HOLD/frozen flags with a deck on air). Run `npm run test:e2e:dock` -> FAIL.
- [ ] **Step 2:** Implement `ViewMenu`, Header prop `view: { open; onChoose; onReset }` rendered before `OutputMenu` in the header actions, App wiring (`onOpenPanels` from DockArea keeps `openPanels` in sync with `onDidAddPanel`/`onDidRemovePanel`).
- [ ] **Step 3:** `npm run typecheck && npx vitest run` + `npm run test:e2e:dock` -> PASS; keyboard: ArrowUp/Down/Home/End move in the menu (assert via `onMenuKeyDown` behaviour in e2e), Escape returns focus to the trigger.
- [ ] **Step 4: Commit** `feat(dock): View menu and Reset layout`.

---

## Phase 3: pop-out

### Task 7: Main side: pop-out window handler, display recovery, throttling

**Files:**
- Create: `src/main/popout-policy.ts`, `src/main/popout-policy.test.ts`
- Modify: `src/main/index.ts` (`createWindow` 1787-1836)

**Interfaces:**
- Produces (`popout-policy.ts`):
  - `export interface Box { x: number; y: number; width: number; height: number }`
  - `export function isPopoutUrl(url: string, devUrl: string | undefined): boolean` — true only for `app://bridgecast/popout.html` (dev: `<dev origin>/popout.html`), any query, no userinfo/port.
  - `export function parseWindowFeatures(features: string): Partial<Box>` — parses `left,top,width,height` (also `screenX`/`screenY`, `innerWidth`/`innerHeight`) from a `window.open` features string; non-finite values dropped. Verify the exact string dockview emits by logging it once in Step 1.
  - `export function clampToDisplays(box: Box, workAreas: readonly Box[], primary: Box): Box` — if `box` intersects some work area by at least 100x60 px: shift it fully inside that area (shrink to fit if larger); otherwise centre it (same size, shrunk to fit) on `primary`.
  - `export const POPOUT_MIN = { width: 240, height: 160 }`
  - `export function popoutWindowOptions(features: string, workAreas: readonly Box[], primary: Box): Electron.BrowserWindowConstructorOptions` — `{ ...clamped box, minWidth, minHeight, autoHideMenuBar: true, title: 'Bridgecast', backgroundColor: '#13141b' (token --bg), webPreferences: { sandbox: false, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false } }`. No `preload`.
- `createWindow`: operator `webPreferences` gain `backgroundThrottling: false` (it has none today). `setWindowOpenHandler(details)`: `isPopoutUrl(details.url, devUrl)` -> `{ action: 'allow', overrideBrowserWindowOptions: popoutWindowOptions(details.features, screen.getAllDisplays().map(d=>d.workArea), screen.getPrimaryDisplay().workArea) }`; `http(s)` -> `shell.openExternal` + deny; else deny (today's behaviour). `mainWindow.webContents.on('did-create-window', (child) => { child.webContents.setWindowOpenHandler(() => ({ action: 'deny' })); child.webContents.on('will-navigate', (e) => e.preventDefault()) })`. When the main window closes the app quits (existing `closed` handler), which closes the pop-outs.
- `popout.html` already exists from Task 1. In dev Vite serves `/popout.html` at the dev origin.

- [ ] **Step 1: Failing tests** (`popout-policy.test.ts`): `isPopoutUrl('app://bridgecast/popout.html')` true, `?x=1` true, `app://bridgecast/index.html` false, `app://evil/popout.html` false, `file:///x/popout.html` false, `http://localhost:5173/popout.html` true only with `devUrl='http://localhost:5173'`, `javascript:` false. `parseWindowFeatures('popup=1,left=100,top=50,width=800,height=600')` -> `{x:100,y:50,width:800,height:600}`; `'left=abc'` -> `{}`. `clampToDisplays`: inside primary unchanged; fully outside (`x: 5000`) with one display -> centred on primary; on a second display present -> unchanged; partially off the left edge -> shifted inside; larger than the work area -> shrunk to it; mostly off (only 20 px visible) -> treated as off (centred on primary). `popoutWindowOptions(...)` has `webPreferences.sandbox === false`, `contextIsolation === true`, `backgroundThrottling === false`, no `preload`, and min size fields.
- [ ] **Step 2:** `npx vitest run src/main/popout-policy.test.ts` -> FAIL. **Step 3:** implement and wire `createWindow`. **Step 4:** PASS.
- [ ] **Step 5:** `npm run typecheck && npm run test:e2e:all` -> no regressions (window-open handler change only affects `window.open`).
- [ ] **Step 6: Commit** `feat(popout): window-open handler, display clamp and unthrottled operator window`.

### Task 8: Renderer: shared window registry, key handling, per-window audit

**Files:**
- Create: `src/renderer/src/operator-windows.ts`, `src/renderer/src/operator-windows.test.ts`, `src/renderer/src/dock/window-safety.test.ts`
- Modify: `main.tsx` (focus-ring listeners 31-62; register `window`), `App.tsx` (keydown effect 387-415; `document.activeElement` use at ~393 and 530), `components/Program.tsx:310-325`, `components/OffAirButton.tsx:45-65`, `components/OutputMenu.tsx:66-93`, `components/EventTabs.tsx:105-125`, `components/DeckSound.tsx:25-50`, `components/Library.tsx` (225, 832, 898-899), `components/AddWebDialog.tsx` (41, 87-100, 212), `components/EventCanvasDialog.tsx` (56-107, 160), `components/DeckSettings.tsx:87`, `components/menuNav.ts` (`menuFocusTarget`/`onMenuKeyDown` `document.activeElement`, `useContextMenu` document queries), `components/Strip.tsx`, `components/Segmented.tsx`, `use-web-interact.ts:108`, `use-monitor-zoom.ts` (rAF), `components/ViewMenu.tsx`

**Interfaces:**
- Produces (`operator-windows.ts`):
  - `export interface WindowTarget { addEventListener(type: string, fn: (e: any) => void, opts?: boolean | { capture?: boolean; passive?: boolean }): void; removeEventListener(type: string, fn: (e: any) => void, opts?: boolean | { capture?: boolean }): void }`
  - `export function createWindowRegistry<W>(): { add(w: W): () => void; each(cb: (w: W) => void | (() => void)): () => void }` — `each` calls `cb` for every current window and every window added later; a window's cleanup runs when it is removed (the disposer returned by `add`) or when `each`'s own disposer runs.
  - `export const operatorWindows: ReturnType<typeof createWindowRegistry<WindowTarget>>`
  - `export function listenOperatorWindows(type: string, fn: (e: Event) => void, opts?: boolean | { capture?: boolean; passive?: boolean }): () => void` — attaches to every registered window now and later.
  - `export function installFocusRing(win: Window): () => void` (the two listeners now in `main.tsx`).
- `main.tsx`: `operatorWindows.add(window)` at start (operator role only), `operatorWindows.each(installFocusRing)`.
- Rule (Review Focus 4): while any of these is open, shortcuts must not fire from ANY window: tour (`tourRef`), `keysClaimed()`, Off air question, output menu, View menu. `OffAirButton` and `OutputMenu` already stop bubbling in capture on the window; with `listenOperatorWindows(..., true)` the same capture handler is installed on each window's own chain, so the existing behavior now holds per window. `App`'s handler becomes one `listenOperatorWindows('keydown', onKey)`; it reads the focused element through `(e.target as Node).ownerDocument.activeElement` instead of the global `document`.

- [ ] **Step 1: Failing tests.** `operator-windows.test.ts` with fake targets (plain objects recording add/removeEventListener): `each` runs for windows already added and for one added later; removing a window runs its cleanup once; the disposer of `each` cleans up all windows and ignores later ones; `listenOperatorWindows` attaches the same `fn` and `capture` flag to two windows and removes both on dispose. `window-safety.test.ts` (reads sources with `fs`): for the panel-reachable files `components/{Library,Strip,DeckSettings,DeckSound,Controls,UpNext,DeckPanel,NotesPanel,AddWebDialog,EventCanvasDialog,Segmented,Switch,SectionRow,StatusTag,Slide,SlideLayers,MediaBar}.tsx`, `components/menuNav.ts` and `use-web-interact.ts` none contains `\bdocument\.(activeElement|querySelector|querySelectorAll|getElementById|body|addEventListener)`, a bare global `addEventListener(`/`removeEventListener(` (not preceded by `.`), `\binnerWidth\b|\binnerHeight\b`, or `\bwindow\.(?!api\b|devicePixelRatio\b)`, except lines carrying the marker comment `// main-window-only: <reason>`. Run both -> FAIL (the second lists the offenders).
- [ ] **Step 2:** Implement `operator-windows.ts`; convert each listed call site: global window/document listeners -> `listenOperatorWindows`; element-scoped code -> `el.ownerDocument` / `el.ownerDocument.defaultView` (`querySelector`, `activeElement`, `innerHeight` for `fitMenuTop`/`DeckSound` clamping, `requestAnimationFrame`, `ResizeObserver` is fine where the observed element is in the pop-out); modal dialogs portal to `anchor.ownerDocument.body` (a tiny `useOwnerBody(ref)` hook in `components/menuNav.ts` or a new `use-owner-body.ts`; the trap and `getElementById('root')` lookups use the dialog box's `ownerDocument`); `DropOverlay` and `NewEventDialog` stay main-only (mark with the marker comment, spec: file drops ignored in pop-outs). `Program` is main-only (locked) but its Escape uses `listenOperatorWindows` so Interact can be stopped from a pop-out.
- [ ] **Step 3:** `npx vitest run` -> PASS (guard test clean). `npm run typecheck`. Run `npm run test:e2e && npm run test:e2e:clicker && npm run test:e2e:layout` -> no regressions (the keyboard behavior in the main window is unchanged).
- [ ] **Step 4: Commit** `refactor(dock): per-window listeners through a registry`.

### Task 9: Pop-out UX: header action, dock-back, failure notice, theme mirror, e2e

**Files:**
- Create: `src/renderer/src/dock/popout-window.ts`, `e2e/popout.mjs`
- Modify: `dock/HeaderActions.tsx`, `dock/DockArea.tsx`, `styles/dock.css`, `package.json`, `docs/test-checklist.md`

**Interfaces:**
- Produces (`popout-window.ts`): `export function mirrorRootState(from: Document, to: Document): () => void` copies `data-theme`, `data-accent`, `data-reduce-motion` and the inline `style` custom properties from `from.documentElement` to `to.documentElement` now and on a `MutationObserver` in the opener; returns a disposer.
- `HeaderActions.tsx`: right header action "Pop out" button (`aria-label="Pop out <panel title>"`, Phosphor icon) calling `api.addPopoutGroup(group, { popoutUrl: '/popout.html' })` (Task 7 allows exactly this page; the path is relative so it resolves on the app origin in both dev and packaged). Hidden for the group containing `program`, and inside a pop-out the action becomes "Dock back" (`api.moveGroupOrPanel` into the default place, verify the method name from the d.ts; fall back to `placementFor`).
- `DockArea` subscriptions: `onDidAddPopoutGroup(e)` -> `operatorWindows.add(e.window)`, `mirrorRootState(document, e.window.document)`, `e.window.focus()`; `onWillClosePopoutWindow(e)` -> dispose both (the window is still live there) — the panels dock back automatically when the operator closes the pop-out (verify in the e2e; if dockview only removes the group, call the dock-back placement in `onDidRemovePopoutGroup`); `onDidOpenPopoutWindowFail(f)` -> panel stays docked, `announce`-style note "Could not open the pop-out window. The panel stays where it is." (use the existing `SaveNote`/`ActionError` pattern through a callback prop). Saved pop-outs restore through `fromJSON` (Task 5) — handler is already in place because Task 7 ships first.

- [ ] **Step 1: `e2e/popout.mjs`** (Playwright; `linuxArgs`; `electronApp.waitForEvent('window')` for the pop-out page; temp userData; a deck imported so Up next shows a card). Checks:
  - Pop out Up next: new window appears, URL starts `app://bridgecast/popout.html`, contains `[data-testid=next-card]`; `data-theme` equals the main window's; toggling the theme in the main window updates the pop-out. Pop-out `window.api` calls rejected or absent (`typeof popup.evaluate(() => window.api?.listEvents)` is either `undefined` or the call rejects with the not-app-window error).
  - Real key presses with focus in the pop-out (`popup.bringToFront(); popup.keyboard.press('ArrowRight')`, then Space, `B`, `F`, `K`): Up next position (`[data-testid=next-pos]`) advances; Program on the main window shows Black after `B`; no double fire (one press = one step).
  - Review Focus 4: open the Off air question in the main window (click `Off air`), press ArrowRight in the pop-out -> no step; Esc in the pop-out closes the question. Open the output menu, same. Focus a text input in the pop-out (deck rename) -> Space types, no Next.
  - Review Focus 5: pop out Decks; right-click a deck row -> context menu inside the pop-out document; `Add web` dialog opens in the pop-out document (`popup.locator('dialog, [role=dialog]')`), click outside closes it.
  - Program has no pop-out button and its tab cannot be dragged into the pop-out.
  - Minimised main window: `app.evaluate(({BrowserWindow}) => { const w = BrowserWindow.getAllWindows().find(w=>w.getTitle()==='Bridgecast' && !w.isDestroyed()); w.minimize(); return w.isMinimized() || !w.isVisible() })` (xvfb has no window manager: fall back to `hide()` and say so in the log), then press ArrowRight in the pop-out repeatedly and assert the pop-out's `next-pos` and card image change within 1 s each time (`backgroundThrottling: false` proof); restore.
  - Close via the OS path (`app.evaluate` closes the pop-out `BrowserWindow`): panel is back in the main window in a group, the program state unchanged.
  - Quit and restart (Review Focus 2): pop out Notes, close the app gracefully (`app.close()`), relaunch with the same userData -> a pop-out window opens again with Notes, no user gesture; layout JSON in `localStorage` still lists the pop-out group before the relaunch (read before closing, compare after).
  - Off-display (Review Focus 3): after pop-out, rewrite `localStorage['dock-layout']` popout box to `left: 12000, top: 9000`, relaunch -> pop-out opens, its bounds (`app.evaluate` `BrowserWindow.getBounds()`) are inside `screen.getPrimaryDisplay().workArea`.
  - Failure: `win.evaluate(() => { window.open = () => null })`, click Pop out -> notice text visible, panel still docked.
  - Reset layout with a pop-out open -> pop-out window closes, default layout.
- [ ] **Step 2:** Run `xvfb-run -a -s '-screen 0 2560x1440x24' node e2e/popout.mjs` -> FAIL. **Step 3:** implement the files above. **Step 4:** package.json `"test:e2e:popout": "electron-vite build && node e2e/popout.mjs"`, add to `test:e2e:all`; rerun -> all `ok`; then `npm run test:e2e:all`.
- [ ] **Step 5: `docs/test-checklist.md`**, new section `## Dockable layout and pop-out (Windows)` (UNVERIFIED on real Windows): installer build loads (no blank window, theme and accent kept after updating from a `file://` build); real key presses Space, arrows, F, B, K, N, D, the global clicker with focus in a pop-out on a second monitor; pop-out onto the second monitor, minimise the main window and watch Up next keep updating; unplug the monitor with a pop-out open, restart: the pop-out comes back on the primary display; HDMI output and OMT/NDI unaffected by dragging, grouping and Reset layout while a slide is on air; close the pop-out with the window X: panel returns; quit with pop-outs open, restart: they come back; Windows taskbar shows pop-outs as separate windows; drag a file onto a pop-out: ignored, no navigation.
- [ ] **Step 6: Commit** `feat(popout): pop-out header action, dock-back, recovery and e2e`.

---

## Phase 4: Audio Mixer panel

### Task 10: Audio Mixer becomes the `audio` panel

**Files:**
- Modify: `src/renderer/src/dock/panels.ts` (+`panels.test.ts`), `dock/panel-components.tsx`, `dock/ConsoleContext.tsx`, `App.tsx`, the right-panel host of the Audio tab (as left by the audio-mixer plan), `e2e/dock.mjs`, `e2e/popout.mjs`

**Interfaces:**
- Consumes: `AudioMixer` component and its props from `docs/superpowers/plans/2026-11-28-audio-mixer.md` (read that plan's final signature first), Tasks 3-9.
- Produces: `PanelId` gains `'audio'`; `PANELS` gains `{ id: 'audio', title: 'Audio', locked: false }`; default placement `{ id: 'audio', ref: 'deck-settings', direction: 'within' }` (third tab in the right column group, same place as the old Audio tab); `ConsoleProps.audio`; `PANEL_COMPONENTS.audio`.

- [ ] **Step 1: Failing tests:** extend `panels.test.ts`: `PANELS` has 7 unique ids, still exactly one locked; `defaultPlacements` contains audio within `deck-settings`; `placementFor('audio', new Set(['program']), s)` -> right of program; `inspectLayout` of the default fixture is still ok and a saved layout from before this task (the 6-panel fixture) is ok with `unknown: []` and gets no audio panel until opened from View. `panel-components.test.ts` key set equals `PANELS`. Run -> FAIL.
- [ ] **Step 2:** Implement. The mixer's ⚙ (`onOpenDeckSettings`) selects the deck and opens or focuses the `deck-settings` panel through the dock API (it no longer switches a right-panel tab). Delete the Audio tab and its code path from the right panel (it no longer exists after Task 4 unless Task 4 Step 0 already did the work). The mixer's meters/timers must keep running when the panel is in a pop-out and the main window is minimised: meters write DOM nodes through `el.ownerDocument.defaultView` timers owned by the opener; extend `window-safety.test.ts` file list with `AudioMixer.tsx` and its children.
- [ ] **Step 3:** e2e: `dock.mjs` View now lists 7 rows, Audio opens at its default place and Reset restores it; `popout.mjs` pops Audio out, plays the e2e sound source of the mixer plan, the pop-out meter changes while the main window is minimised, closing the pop-out docks it back and the output sound (master volume and `OutputAudio` gain) is unchanged by every layout operation (assert through the `PPT_OUTPUT_DUMP` state dump used by `smoke.mjs`).
- [ ] **Step 4:** `npm run typecheck && npx vitest run && npm run test:e2e:all` -> all pass. Add to `docs/test-checklist.md` section above: Audio panel popped out to a second monitor with the main window minimised shows live meters, sliders there change the real output level.
- [ ] **Step 5: Commit** `feat(dock): Audio Mixer as a dockview panel`.

---

## Self-Review

- **Spec coverage:** scheme loading incl. all four windows, slide CORS, worklets/PDF worker, localStorage carry-over (T1); dockview, registry, default layout, persistence, View, Reset (T2-6); pop-out handler with the spike's webPreferences, shared keys + focus ring, throttling, close/dock-back, failure notice, off-display recovery in main with `screen`, Reset closing pop-outs (T7-9); Audio panel (T10). File drops in pop-outs ignored (T8 marker). Program locked (T4, T6 e2e). Header stays outside the dock (T4). Named workspaces, floating groups and moving output windows are non-goals and absent.
- **Spec points found contradicted or unmapped:**
  - `slide://` already has `corsEnabled: true` and video ACAO; the real gap is ACAO on image/PDF/thumb responses (T1).
  - `isOwnOrigin` (`permissions.ts`), `isAppPageUrl` (`host-rules.ts`, used by every `appHandle` IPC gate) and the web-session `display-capture` policy accept only `file:`/dev origins; the spec does not mention them. Without T1's change every IPC call from `app://` is refused.
  - Spec says "check what the operator window has today" for throttling: nothing set today; T7 adds `backgroundThrottling: false`.
  - `roleOf` (`index.ts` ~946) maps any unknown `webContents` to `'prepare'`, so pop-outs would read as Prepare windows; harmless because `popout.html` is refused by `isAppPageUrl` (T9 e2e proves `window.api` is unusable there).
  - Quit with pop-outs open: dockview docks them back during teardown, which would erase them from the saved layout; spec silent, handled by `freeze` (T5).
  - `electron-vite` needs a second renderer input for `popout.html`; spec silent (T7).
  - Spec: "unknown panel ids dropped" is done after `fromJSON` by closing them, not by editing the JSON (T3/T5).
  - Dockview API names to verify against the installed d.ts (T2): per-panel `renderer` vs `defaultRenderer`, `onWillDragPanel`/`onWillDragGroup`, dock-back method, `.dv-sash` class. Names confirmed in Context7: `DockviewReact`, `onReady`, `addPanel` with `position {referencePanel, direction}`, `addPopoutGroup(group, { popoutUrl, box })`, `toJSON`/`fromJSON`, `onDidLayoutChange`, `onDidAddPopoutGroup` (event has `.window`), `onWillClosePopoutWindow`, `onDidOpenPopoutWindowFail` (reasons `blocked|url-refused|unscriptable|closed`), `group.locked = true | 'no-drop-target'`, `tabComponents`, `rightHeaderActionsComponent`. Locking a group does not prevent closing or dragging, hence the custom Program tab and drag guards.
- **Placeholders:** none; steps that say "verify" name what to verify and where.
- **Type consistency:** `PanelId`, `Placement`, `DockHandle`, `ConsoleProps`, `listenOperatorWindows` are defined once and reused with the same names.
- **Proportion:** signatures, test names, exact values; no bodies.
