# Exclusive Clicker Keys Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** On Windows, while the clicker feature is on and no Bridgecast window is focused, the configured keys reach only Bridgecast, with a visible header indicator and a `globalShortcut` fallback.

**Architecture:** A new helper `native/key-bridge` holds a `WH_KEYBOARD_LL` hook and speaks the existing JSON-lines protocol (`BridgeClient`). `KeyHookSupervisor` in main starts, pings and restarts it. `GlobalClicker` stays the single owner of "take or release": it uses the hook when ready, else `globalShortcut`. The key list is a new setting shared by both paths.

**Tech Stack:** Electron, React, TypeScript, C# net48 (Win32 `SetWindowsHookEx`), Vitest (node env, no jsdom), Playwright e2e.

**Spec:** `docs/superpowers/specs/2026-11-29-exclusive-clicker-keys-design.md`. Read it first; it is in Indonesian, and the UI copy is English. Spike source: `git show bb5ed72:native/clicker-spike/Listener.cs` and `Native.cs`.

## Global Constraints

- Key table (name, VK, accelerator, action, default): `pagedown` 0x22 `PageDown` next on; `right` 0x27 `Right` next on; `down` 0x28 `Down` next on; `pageup` 0x21 `PageUp` prev on; `left` 0x25 `Left` prev on; `up` 0x26 `Up` prev on; `b` 0x42 `B` toggleBlack off; `period` 0xBE `.` toggleBlack off; `f5` 0x74 `F5` toggleBlack off; `escape` 0x1B `Escape` toggleBlack off.
- Take keys only while: setting on, operator window open, no Bridgecast window focused, and something on air (`ProgramState.shown !== null`). `shouldRegisterClicker` gains `onAir`; `ClickerDeps` gains `onAir()`; `ClickerStatus` gains `onAir`; `state.onChange` calls `clicker.sync()`. `sync()` broadcasts by comparing with the last broadcast status. Both paths (hook and `globalShortcut`) obey the gate. Done in Task 2.
- Injected keys are captured like physical ones; only injected events with `dwExtraInfo == 0x42434B31` (Bridgecast's own tag; nothing in Bridgecast injects today) pass. Keys with Ctrl/Alt/Shift/Win held always pass. One event per physical press. A key-up is swallowed only if its key-down was.
- The helper never logs, prints or sends a key outside the list it was given. No I/O inside the hook callback.
- Heartbeat: helper reinstalls its hook every 5000 ms; main pings every 1000 ms, 3000 ms without reply = hung; give up after 3 restarts.
- Do not elevate. Do not touch `ppt-bridge` or `web-bridge`.
- Test env flag: `PPT_KEY_HOOK_FAKE=1|missing`, honoured only when `PPT_OUTPUT_DUMP` is set.
- e2e must never install a real hook: with `PPT_OUTPUT_DUMP` set and no `PPT_KEY_HOOK_FAKE`, there is no hook (shortcut path).
- Copy (exact):
  - Chip: `Clicker`, `Keys taken`, `Keys free` (off air), `Clicker off`. Off-air title: `Nothing is on air, so clicker keys go to other apps. Click to turn the clicker off.` Other titles: `Clicker keys work in other apps. Click to turn off.` / `Clicker works only while Bridgecast is focused. Click to turn on.`
  - Settings hint: `While something is on air and no Bridgecast window is focused, the keys below go to Bridgecast instead of other apps. This includes the same keys on your keyboard.`
  - Row labels: `Next`, `Previous`, `Black`.
  - `B and . cannot be typed in other apps while Bridgecast is in the background.`
  - `No keys are selected, so nothing is taken.`
  - `An app running as administrator still gets these keys.`
  - `The key helper could not start. Some apps may still get these keys.`
- UI tasks load the `impeccable` skill and follow `DESIGN.md` / `PRODUCT.md`. Use existing tokens and chip classes; do not touch the dark palette.
- Check Context7 docs before using an Electron or Playwright API you are unsure of.
- Prettier: no semicolons, single quotes, width 100. No new lint errors (8 known).
- Commits: `git -c user.name="Gerson Sebastian" -c user.email="sebastiangerson24@gmail.com" commit ...`. Stage only your own files. No Claude attribution. Do not commit `bin/` or `obj/`.

## Review Focus

1. **A key is held while focus moves** (arming or disarming between key-down and key-up). No app may see half a key. Test: Task 4 selftest.
2. **The helper dies while Bridgecast is in the background.** Shortcuts must be claimed at once, then released when the helper is ready again, with no double step. Test: Task 3.
3. **The operator types in a Bridgecast text field right after clicking back.** Nothing is taken, and a late `key` event dispatches nothing. Test: Task 3 (late event), Task 4 selftest (parent pid).
4. **The key list changes while the keys are claimed.** Removed keys are released, new ones claimed. Test: Task 2.
5. **Settings turned off during a restart backoff.** No helper is started afterwards. Test: Task 3.

---

### Task 1: Configurable key list

**Files:**
- Modify: `src/shared/clicker.ts`, `src/shared/settings.ts`, `src/main/settings.ts`
- Test: `src/shared/clicker.test.ts`, `src/main/settings.test.ts` (and any test that builds a full `Settings`)

**Interfaces:**
- Produces:
  - `type ClickerKeyId = 'pagedown' | 'right' | 'down' | 'pageup' | 'left' | 'up' | 'b' | 'period' | 'f5' | 'escape'`
  - `CLICKER_KEYS: readonly { id: ClickerKeyId; vk: number; accelerator: string; label: string; action: Action }[]` (replaces the 4-entry list; labels `PageDown`, `Right`, `Down`, `PageUp`, `Left`, `Up`, `B`, `.`, `F5`, `Esc`)
  - `DEFAULT_CLICKER_KEYS: readonly ClickerKeyId[]` (the first six)
  - `sanitizeClickerKeys(raw: unknown): ClickerKeyId[]`
  - `Settings.clickerKeys: ClickerKeyId[]`

- [ ] **Step 1: Write the failing tests**

```ts
it('lists ten keys; arrows and page keys are on by default', () => {
  expect(DEFAULT_CLICKER_KEYS).toEqual(['pagedown', 'right', 'down', 'pageup', 'left', 'up'])
  const m = Object.fromEntries(CLICKER_KEYS.map((k) => [k.id, [k.vk, k.action.type]]))
  expect(m.down).toEqual([0x28, 'next'])
  expect(m.up).toEqual([0x26, 'prev'])
  expect(m.period).toEqual([0xbe, 'toggleBlack'])
  expect(CLICKER_KEYS).toHaveLength(10)
})
it('keeps known ids once, in table order; an empty list stays empty', () => {
  expect(sanitizeClickerKeys(['f5', 'right', 'right', 'x', 3])).toEqual(['right', 'f5'])
  expect(sanitizeClickerKeys([])).toEqual([])
  expect(sanitizeClickerKeys(undefined)).toEqual([...DEFAULT_CLICKER_KEYS])
  expect(sanitizeClickerKeys('right')).toEqual([...DEFAULT_CLICKER_KEYS])
})
```

Replace the old `CLICKER_KEYS` test. In `src/main/settings.test.ts`: `sanitizeSettings({}).clickerKeys` equals the default.

- [ ] **Step 2: Run** `npx vitest run src/shared/clicker.test.ts src/main/settings.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** `sanitizeClickerKeys` = filter `CLICKER_KEYS` ids by membership in the array. Add the field to `Settings`, `sanitizeSettings`, `DEFAULT_SETTINGS`.
- [ ] **Step 4: Run** the same command. Expected: PASS. (`clicker.test.ts` in main fails until Task 2.)
- [ ] **Step 5: Commit** with Task 2 (the tree does not pass in between).

---

### Task 2: GlobalClicker uses the key list; IPC to change it

**Files:**
- Modify: `src/main/clicker.ts`, `src/shared/clicker.ts` (`ClickerStatus`), `src/shared/ipc.ts`, `src/preload/index.ts`, `src/main/index.ts` (settings store near `saveGlobalClicker`, handlers near `Invoke.clickerSet`, `new GlobalClicker`)
- Test: `src/main/clicker.test.ts`, `src/shared/clicker-note.test.ts`

**Interfaces:**
- Produces:
  - `ClickerDeps.keys(): ClickerKeyId[]`
  - `ClickerStatus` adds `keys: ClickerKeyId[]`, `mode: 'exclusive' | 'shortcut'`, `problem: string | null` (this task: `'shortcut'`, `null`)
  - IPC `clicker:set-keys` `{ args: [keys: ClickerKeyId[]]; result: ClickerStatus }`; `Api.setClickerKeys(keys)`
  - `SettingsStore.saveClickerKeys(keys)`

- [ ] **Step 1: Write the failing tests** (extend `rig()` with `st.keys = [...DEFAULT_CLICKER_KEYS]`, `keys: () => st.keys`)

```ts
it('claims exactly the configured keys and follows a change while claimed', () => {
  const { c, reg, st } = rig()
  c.sync()
  expect([...reg.keys()].sort()).toEqual(['Down', 'Left', 'PageDown', 'PageUp', 'Right', 'Up'])
  st.keys = ['pagedown', 'b']
  c.sync()
  expect([...reg.keys()].sort()).toEqual(['B', 'PageDown'])
})
it('B toggles Black; no keys means nothing is claimed', () => {
  const { c, dispatched, reg, st } = rig()
  st.keys = ['b']
  c.sync()
  c.press('B')
  expect(dispatched).toEqual([{ type: 'toggleBlack' }])
  st.keys = []
  c.sync()
  expect(reg.size).toBe(0)
  expect(c.status().active).toBe(false)
})
```

- [ ] **Step 2: Run** `npx vitest run src/main/clicker.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `claim()`, first unregister claimed accelerators not in the current list. Map labels for `failed` as before. The IPC handler uses `operatorOnly`, rejects a non-array with `The clicker keys are not valid. Reload the app, then try again.`, saves `sanitizeClickerKeys(keys)`, calls `clicker.sync()`.
- [ ] **Step 4: Run** `npm test && npm run typecheck`. Expected: PASS. Update fixtures that build a `ClickerStatus`.
- [ ] **Step 5: Commit** `feat(clicker): configurable keys, Down and Up included`

---

### Task 3: Hook client, fake, supervisor

**Files:**
- Create: `src/main/key-hook.ts`, `src/main/key-hook.test.ts`
- Modify: `src/main/clicker.ts`, `src/main/index.ts`, `src/main/slideshow/bridge-protocol.ts` (`BridgeCmd` adds `'set'`; events add `'key'`), `e2e/clicker.mjs`
- Test: `src/main/clicker.test.ts`

**Interfaces:**
- Consumes: Task 1 and 2 types; `BridgeClient`, `BridgeChild` (export from `powerpoint-engine.ts`, already exported).
- Produces (`key-hook.ts`):

```ts
export interface KeyHook {
  start(): Promise<void> // rejects when the helper cannot start
  set(vks: number[]): Promise<void> // [] = take nothing
  ping(): Promise<void>
  stop(): void
  on(ev: 'key', cb: (vk: number) => void): void
  on(ev: 'exit', cb: () => void): void // unasked exit only
}
export class HelperKeyHook implements KeyHook // ({ exe, parentPid, spawn?, exists? }); spawns `exe --parent <pid>`; start = spawn + first ping (3000 ms)
export class FakeKeyHook implements KeyHook // ({ missing?: boolean }); fields `taken: number[]`; press(vk): boolean (false when vk not taken)
export function keyBridgeExePath(o: { packaged: boolean; resourcesPath: string; appPath: string }): string
  // packaged: resources/key-bridge/key-bridge.exe, else native/key-bridge/bin/Release/net48/key-bridge.exe
export class KeyHookSupervisor {
  constructor(d: { create(): KeyHook; onKey(vk: number): void; onChange(): void; warn(m: string): void })
  readonly ready: boolean
  readonly failed: boolean
  run(on: boolean): void // false stops the helper and clears failed and the restart count
  take(vks: number[]): void // remembered and resent after a restart
}
```

- `ClickerDeps.hook?: Pick<KeyHookSupervisor, 'ready' | 'failed' | 'run' | 'take'>`; `GlobalClicker.hookKey(vk: number): void`.
- `problem` = `The key helper could not start. Some apps may still get these keys.` when `hook.failed`.

- [ ] **Step 1: Write the failing tests** (`vi.useFakeTimers()`; fake hook factory that records instances)

```ts
// key-hook.test.ts
it('is ready after start and sends the remembered keys', ...)      // run(true); take([34]) -> ready, taken == [34]
it('restarts after an exit and after a ping without answer', ...)  // new instance each time, keys resent
it('gives up after three restarts', ...)                           // failed true, ready false, 4 instances, no 5th
it('a start that rejects counts as a restart and ends in failed', ...)
it('run(false) during the backoff starts nothing more', ...)       // Review Focus 5
it('run(false) then run(true) clears failed', ...)
it('HelperKeyHook passes --parent, sends set, and reports key events', ...) // fake BridgeChild as in powerpoint-engine.test.ts
it('HelperKeyHook start rejects when the exe does not exist', ...)

// clicker.test.ts
it('with a ready hook, takes the VKs instead of registering shortcuts', () => {
  // background: reg.size === 0, hook.taken === [34, 39, 40, 33, 37, 38]
  // status: mode 'exclusive', active true, failed []
})
it('focus empties the hook list and a late key event dispatches nothing', () => {
  // st.focused = true; c.sync(); hook.taken === []; c.hookKey(34); dispatched === []
})
it('falls back to shortcuts while the hook is not ready, and releases them when it returns', ...) // Review Focus 2
it('a failed hook reports the problem text and mode shortcut', ...)
it('runs the helper only while enabled with the operator window open', ...)
```

- [ ] **Step 2: Run** `npx vitest run src/main/key-hook.test.ts src/main/clicker.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Restart delay 1000 ms (`setTimeout`, cleared by `run(false)`). `run(true)` while running or failed does nothing. The supervisor's `onChange` calls `clicker.sync()`; `sync()` must be safe to re-enter from it (call `onChange` only on change of `ready`/`failed`, and never synchronously from `run`/`take`). `hookKey` re-checks `shouldRegisterClicker` before dispatch.
- [ ] **Step 4: Wire `index.ts`.** Hook choice: `PPT_OUTPUT_DUMP` + `PPT_KEY_HOOK_FAKE` → `FakeKeyHook` (`missing` rejects at start), exposed as `globalThis.__pptKeyHook` (the latest instance); `PPT_OUTPUT_DUMP` without it → no hook; `win32` → `HelperKeyHook` with `parentPid: process.pid`; other platforms → no hook. `will-quit` calls `run(false)`.
- [ ] **Step 5: Extend `e2e/clicker.mjs`.** Keep the existing launch. Add a second launch with `PPT_KEY_HOOK_FAKE: '1'`: blurred → `mode === 'exclusive'`, `__pptKeyHook.press(34)` advances, `press(40)` advances, `press(0x42)` is false; after `setClickerKeys(['b'])`, `press(0x42)` toggles Black; focused → `press(34)` false. Third launch with `missing`: status `mode === 'shortcut'` and `problem` set.
- [ ] **Step 6: Run** `npm test && npm run typecheck && npm run test:e2e:clicker`. Expected: PASS (Linux headless: prefix `xvfb-run -a -s '-screen 0 2560x1440x24'`).
- [ ] **Step 7: Commit** `feat(clicker): key hook supervisor with shortcut fallback`

---

### Task 4: `native/key-bridge` helper and packaging

**Files:**
- Create: `native/key-bridge/{KeyBridge.csproj,Program.cs,Hook.cs,Policy.cs,SelfTest.cs,README.md,.gitignore}`, `scripts/build-key-bridge.sh`, `scripts/build-key-bridge.ps1`
- Modify: `package.json` (`build:key-bridge`, `build:key-bridge:win`), `electron-builder.yml` (win `extraResources`: `key-bridge.exe`, `.exe.config` to `key-bridge`), `scripts/release.mjs`

**Interfaces:**
- Consumes: the protocol Task 3 speaks: `{id,cmd:"set",keys:[int]}` → `{id,ok:true}`; `{id,cmd:"ping"}` → `{id,ok:true}`, or `ok:false,code:"hook"` when the hook is not installed; event `{"event":"key","vk":34}`; argument `--parent <pid>`; stdin EOF exits.
- `Policy.cs` (pure, no Win32):

```csharp
class Policy {
  public void Set(IEnumerable<uint> keys);
  public Verdict Decide(uint vk, bool up, bool ownInjected, bool modifierHeld, bool parentForeground, long nowMs);
}
struct Verdict { public bool Swallow, Send; }
```

- [ ] **Step 1: Write `SelfTest.cs` first** (`key-bridge.exe --selftest`, exit code = failures), cases: own tagged injection passes; other injected keys are treated as physical (the hook passes `ownInjected` only); listed down is swallowed and sent once; repeat swallowed, not sent; up after a swallowed down is swallowed, also after `Set([])`; up without a swallowed down passes, also after `Set` armed it mid-press; modifier held passes; parent foreground passes; unlisted passes; a down 2001 ms after the previous down (missed up) is a new press.
- [ ] **Step 2: Build** `dotnet build native/key-bridge/KeyBridge.csproj -c Release` (csproj copied from the spike's, `AssemblyName` `key-bridge`, `Compile Include="..\ppt-bridge\Json.cs"` for `Io`). Expected: FAIL, `Policy` missing.
- [ ] **Step 3: Implement.**
  - `Hook.cs`: from the spike's `Install`/`Hook`/`Run`, without Raw Input. One thread owns the hook and a message loop. A 5000 ms timer installs a new hook, then unhooks the old one. Events go to a `BlockingCollection` drained by a writer thread.
  - Modifiers: `GetAsyncKeyState` for Shift, Ctrl, Alt, LWin, RWin. Foreground: `GetForegroundWindow` + `GetWindowThreadProcessId` == parent pid; query both only for a listed key-down.
  - `Program.cs`: a reader thread parses stdin and posts each request to the hook thread, which applies `set` and answers `ping`. EOF: unhook, exit.
- [ ] **Step 4: Packaging.** In `release.mjs`, turn `helperIsStale()` into a function of helper dir, exe and extra sources, and use it for both web-bridge and key-bridge. Build scripts mirror the web-bridge ones. README: protocol, no-logging rule, `--selftest`, elevated limit.
- [ ] **Step 5: Verify** `npm run build:key-bridge` (or `:win`) builds; on Windows `key-bridge.exe --selftest` prints all PASS and exits 0. On Linux, build only, and say in the report that the selftest did not run.
- [ ] **Step 6: Commit** `feat(clicker): key-bridge low-level keyboard hook helper`

---

### Task 5: Header chip, Settings keys, docs

**Files:**
- Create: `src/renderer/src/components/ClickerChip.tsx`, `src/renderer/src/components/useClickerStatus.ts`, `src/renderer/src/components/clicker-view.ts`, `clicker-view.test.ts`
- Modify: `ClickerSection.tsx`, `Header.tsx` (before `<OutputMenu>`), the header CSS (Grep `.output-chip`), `src/shared/clicker.ts` (`clickerNote` unchanged for shortcut failures), `e2e/clicker.mjs`, `e2e/settings.mjs`, `e2e/layout.mjs` (only if the header overflows), `PRODUCT.md` (line 32 "Keys work only while the operator window has focus" is stale; describe the real rule), `DESIGN.md` (header chip), `CLAUDE.md` (key-bridge, `build:key-bridge`, `PPT_KEY_HOOK_FAKE`), `docs/test-checklist.md` (the spec's 14 field checks, in Indonesian)

**Interfaces:**
- Consumes: `ClickerStatus`, `setClicker`, `setClickerKeys`.
- Produces:
  - `useClickerStatus(): { status: ClickerStatus | null; error: string | null; setOn(on: boolean): void; setKeys(keys: ClickerKeyId[]): void }`
  - `chipView(s: ClickerStatus): { state: 'off' | 'free' | 'ready' | 'taken'; label: string; title: string }`
  - `keyNotes(s: ClickerStatus): string[]` (B/period warning, empty list, administrator line when `mode === 'exclusive'`, `problem`, `clickerNote`)

- [ ] **Step 1: Write the failing tests** (`clicker-view.test.ts`): `chipView` for off (`Clicker off`), off air (`Keys free`), on air and inactive (`Clicker`), active (`Keys taken`), with exact titles; `keyNotes` returns each exact line only under its condition, and `[]` for default keys in shortcut mode with no failures.
- [ ] **Step 2: Run** `npx vitest run src/renderer/src/components/clicker-view.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Load `impeccable` first; follow the spec's UI section.
  - Chip: `.output-chip` shape, `KeyboardIcon` 16px, `aria-pressed={status.enabled}`, `data-testid="clicker-chip"`, `data-state`. `onMouseDown={(e) => e.preventDefault()}` so Space stays Next.
  - `taken`: accent-soft fill, accent border, accent ink. Under 1600px `ready` may be icon only; `taken` and `off` keep their words.
  - Settings: three labelled groups of toggle buttons, `data-testid="clicker-key-<id>"`, `aria-pressed`, disabled while off. Reuse the pressed toggle style already used by hold buttons or segmented controls.
- [ ] **Step 4: e2e.** `clicker.mjs`: blurred → chip `data-state=taken`; click it → setting off, `data-state=off`; Space after a mouse click on the chip still advances. `settings.mjs`: toggling `clicker-key-b` is saved to `settings.json`.
- [ ] **Step 5: Run** `npm test && npm run typecheck && npm run lint && npm run test:e2e:clicker && npm run test:e2e:settings && npm run test:e2e:layout`. Expected: PASS, lint at 8 known errors.
- [ ] **Step 6: Screenshot** the header (three states) and Settings in both themes at 1280px and 1920px; check against `DESIGN.md`.
- [ ] **Step 7: Commit** `feat(clicker): header indicator and key list in Settings`
