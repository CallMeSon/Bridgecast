# Rust migration plan: rust-proto (TypeScript/JavaScript)

2 packages, 210 source files (59151 lines), 194 test files, 224 UI files, grouped into 32 units.

| Ready | Caution | Blocked | Keep in source language |
| ---: | ---: | ---: | ---: |
| 7 | 8 | 1 | 16 |

## Start here

Check runtime dependencies and side effects before porting. Priority combines readiness, loops, tests and size. Test counts show direct runtime imports.

| # | Unit | Status | Next step | Lines | Priority | Readiness | Tests | Bridge | Main risks |
| ---: | --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- |
| 1 | `src/renderer/src/import/` | ready | review | 127 | 67 | 81 | 2 | napi-rs | String offsets and slicing (1); Async and promises (14); Callback-shaped APIs (2) |
| 2 | `site/release/src/lib/` | caution | review | 105 | 56 | 50 | 1 | napi-rs | String offsets and slicing (2); Regex features the `regex` crate lacks (2); Intl and locale-aware strings (2) |
| 3 | `src/shared/` | caution | review | 2513 | 22 | 0 | 35 | napi-rs | Regex features the `regex` crate lacks (17); String offsets and slicing (16); Intl and locale-aware strings (1) |

### `src/renderer/src/import/`

127 lines in 3 files, full import wave 0, priority 67, readiness 81, bridge **napi-rs**.

- 1 npm dependency not in the crate table: check it by hand.
- Leaf: imports no other unit.
- 2 test files import it directly.
- String offsets and slicing x1: `src/renderer/src/import/pdf.ts:34`
- Async and promises x14: `src/renderer/src/import/image.ts:33`, `src/renderer/src/import/image.ts:36`, `src/renderer/src/import/image.ts:46`
- Callback-shaped APIs x2: `src/renderer/src/import/pdf.ts:27`, `src/renderer/src/import/pdf.ts:30`
- Exceptions x14: `src/renderer/src/import/image.ts:19`, `src/renderer/src/import/image.ts:35`, `src/renderer/src/import/image.ts:38`
- Number semantics x4: `src/renderer/src/import/image.ts:23`, `src/renderer/src/import/image.ts:24`, `src/renderer/src/import/pdf.ts:54`

### `site/release/src/lib/`

105 lines in 2 files, full import wave 0, priority 56, readiness 50, bridge **napi-rs**.

- 2 npm dependencies not in the crate table: check them by hand.
- Leaf: imports no other unit.
- 1 test file imports it directly.
- Status caution: read its risks before you pick it.
- String offsets and slicing x2: `site/release/src/lib/releases.ts:35`, `site/release/src/lib/releases.ts:50`
- Regex features the `regex` crate lacks x2: `site/release/src/lib/releases.ts:35`, `site/release/src/lib/releases.ts:50`
- Intl and locale-aware strings x2: `site/release/src/lib/releases.ts:113`, `site/release/src/lib/releases.ts:117`
- Date parsing x1: `site/release/src/lib/releases.ts:117`
- Async and promises x3: `site/release/src/lib/releases.ts:99`, `site/release/src/lib/releases.ts:105`, `site/release/src/lib/releases.ts:109`
- State outside the arguments (globals, environment) x2: `site/release/src/lib/releases.ts:103`
- Insertion-ordered maps and object keys x1: `site/release/src/lib/releases.ts:75`
- Exceptions x1: `site/release/src/lib/releases.ts:107`
- Number semantics x1: `site/release/src/lib/releases.ts:130`

### `src/shared/`

2513 lines in 24 files, full import wave 0, priority 22, readiness 0, bridge **napi-rs**.

- Leaf: imports no other unit.
- 35 test files import it directly.
- Status caution: read its risks before you pick it.
- Regex features the `regex` crate lacks x17: `src/shared/fonts.ts:28`, `src/shared/fonts.ts:41`, `src/shared/media.ts:20`
- String offsets and slicing x16: `src/shared/fonts.ts:33`, `src/shared/media.ts:56`, `src/shared/media.ts:57`
- Intl and locale-aware strings x1: `src/shared/fonts.ts:18`
- Callback-shaped APIs x164: `src/shared/ipc.ts:494`, `src/shared/ipc.ts:495`, `src/shared/ipc.ts:496`
- Reflection and prototypes x15: `src/shared/audio-levels.ts:18`, `src/shared/canvas.ts:12`, `src/shared/canvas.ts:14`
- Insertion-ordered maps and object keys x6: `src/shared/fonts.ts:10`, `src/shared/fonts.ts:11`, `src/shared/program.ts:326`
- Dynamic typing x3: `src/shared/sections.ts:48`, `src/shared/settings.ts:164`, `src/shared/update.ts:19`
- URL and encoding APIs x2: `src/shared/web.ts:33`, `src/shared/web.ts:48`
- Number semantics x9: `src/shared/audio-levels.ts:26`, `src/shared/audio-meter.ts:14`, `src/shared/audio-meter.ts:30`
- Exceptions x2: `src/shared/web.ts:32`, `src/shared/web.ts:47`
- Clock and random numbers x1: `src/shared/program.ts:451`

## Why these picks, and what is left to decide

- `src/renderer/src/import/`: Pick 1 of 3: priority 67, readiness 81, 127 lines, status ready. Runtime wave 0. Review the flagged boundaries before recording.
  - No Rust crate is known for `pdfjs-dist`: find one, or port it first.
  - 2 of 4 exports cannot cross the bridge as declared: `bridge` keeps them in the original and says why.
  - Look at `src/renderer/src/import/pdf.ts:34`.
- `site/release/src/lib/`: Pick 2 of 3: priority 56, readiness 50, 105 lines, status caution. Runtime wave 0. Review the flagged boundaries before recording.
  - Check for shared state on this path. Compare repeated calls and a fresh run.
  - No Rust crate is known for `clsx`, `tailwind-merge`: find one, or port them first.
  - 2 of 5 exports cannot cross the bridge as declared: `bridge` keeps them in the original and says why.
  - Look at `site/release/src/lib/releases.ts:103`, `site/release/src/lib/releases.ts:35`, `site/release/src/lib/releases.ts:50`, `site/release/src/lib/releases.ts:113`, `site/release/src/lib/releases.ts:117`.
- `src/shared/`: Pick 3 of 3: priority 22, readiness 0, 2513 lines, status caution. Runtime wave 0. Review the flagged boundaries before recording.
  - Check for time or randomness on this path. Pin those inputs before recording.
  - 6 of 130 exports cannot cross the bridge as declared: `bridge` keeps them in the original and says why.
  - Look at `src/shared/program.ts:451`, `src/shared/fonts.ts:28`, `src/shared/fonts.ts:41`, `src/shared/media.ts:20`, `src/shared/fonts.ts:33`.
- `src/main/`: Defer this unit until the checks below are resolved. Runtime wave 2. The import cycle includes `src/main/import/`, `src/main/slideshow/`, `src/main/web/`. Check `src/main/omt/`, `src/main/updater/`, `src/shared/` first.
  - `permissionAllowed` is defined twice. Rename one export. If they are in separate files, you can bridge a file alone.
  - Trace one entry through the cycle and test that boundary before splitting it.
  - Check for shared state on this path. Compare repeated calls and a fresh run.
  - Check for time or randomness on this path. Pin those inputs before recording.
  - Capture and compare stdout. Check constructor output separately from class replay.
  - Imports it could not follow (aliases or virtual modules), so its dependencies may be incomplete: `../../resources/icon.png?asset` in `src/main/index.ts`.
  - No Rust crate is known for `@electron-toolkit/utils`, `@ghostery/adblocker-electron`, `electron`: find one, or port them first.
  - 75 of 177 exports cannot cross the bridge as declared: `bridge` keeps them in the original and says why.
  - Look at `src/main/permissions.ts:28`, `src/main/web/policy.ts:17`, `src/main/import/index.ts:28`, `src/main/index.ts:493`, `src/main/web/web-log.ts:14`.

## Order by package

The full import wave includes type-only dependencies. Use the runtime plan under Start here for port order.

### 1. bridgecast (`.`, node, 193 test files)

| Full import wave | Unit | Status | Lines | Readiness | Bridge | Main risks |
| ---: | --- | --- | ---: | ---: | --- | --- |
| 0 | `src/renderer/src/components/icons/custom/` | keep | 37 | 100 | keep | - |
| 0 | `src/renderer/src/components/ui-v2/foundations/` | keep | 21 | 100 | keep | - |
| 0 | `src/renderer/src/lib/` | ready | 19 | 98 | napi-rs | Callback-shaped APIs (1) |
| 0 | `src/main/net/` | caution | 84 | 95 | napi-rs | Callback-shaped APIs (6); Insertion-ordered maps and object keys (1) |
| 0 | `docs/ui/reference/ds2/` | ready | 27 | 82 | napi-rs | String offsets and slicing (2); Async and promises (13) |
| 0 | `src/renderer/src/import/` | ready | 127 | 81 | napi-rs | String offsets and slicing (1); Async and promises (14) |
| 0 | `site/landing/` | ready | 527 | 80 | napi-rs | String offsets and slicing (2); Dynamic typing (2) |
| 0 | `native/web-bridge-linux/` | caution | 977 | 26 | napi-rs | String offsets and slicing (3); Regex features the `regex` crate lacks (1) |
| 0 | `scripts/` | blocked | 1078 | 0 | napi-rs | String offsets and slicing (28); Regex features the `regex` crate lacks (14) |
| 0 | `src/shared/` | caution | 2513 | 0 | napi-rs | Regex features the `regex` crate lacks (17); String offsets and slicing (16) |
| 1 | `src/preload/` | ready | 158 | 93 | napi-rs | Callback-shaped APIs (2) |
| 1 | `src/renderer/src/components/icons/` | ready | 261 | 92 | napi-rs | - |
| 1 | `src/main/updater/` | caution | 221 | 81 | napi-rs | Async and promises (17); Callback-shaped APIs (9) |
| 1 | `src/main/ndi/` | caution | 195 | 74 | napi-rs | String offsets and slicing (4); Callback-shaped APIs (7) |
| 2 | `src/main/omt/` | caution | 1104 | 33 | napi-rs | String offsets and slicing (1); Callback-shaped APIs (50) |
| 2 | `src/renderer/src/` | keep | 38472 | 0 | keep | String offsets and slicing (44); Date parsing (11) |
| 3 | `src/main/` | caution | 11491 | 0 | napi-rs | String offsets and slicing (40); Regex features the `regex` crate lacks (20) |

### 2. bridgecast-release-site (`site/release`, node, 1 test file)

| Full import wave | Unit | Status | Lines | Readiness | Bridge | Main risks |
| ---: | --- | --- | ---: | ---: | --- | --- |
| 0 | `site/release/src/assets/svg/` | keep | 545 | 87 | keep | - |
| 0 | `site/release/src/lib/` | caution | 105 | 50 | napi-rs | String offsets and slicing (2); Regex features the `regex` crate lacks (2) |
| 1 | `site/release/src/assets/data/` | ready | 29 | 100 | napi-rs | - |
| 1 | `site/release/src/components/` | keep | 46 | 79 | keep | String offsets and slicing (3); Regex features the `regex` crate lacks (2) |
| 1 | `site/release/src/components/ui/` | keep | 566 | 66 | keep | - |
| 2 | `site/release/src/components/badge-accordion/` | keep | 33 | 100 | keep | - |
| 2 | `site/release/src/components/blocks/faq-section/` | keep | 29 | 100 | keep | - |
| 2 | `site/release/src/components/timeline/` | keep | 33 | 100 | keep | - |
| 2 | `site/release/src/components/blocks/cta-section/` | keep | 33 | 98 | keep | - |
| 2 | `site/release/src/components/blocks/hero-section/` | keep | 38 | 98 | keep | - |
| 2 | `site/release/src/components/blocks/download-section/` | keep | 108 | 96 | keep | - |
| 2 | `site/release/src/app/` | keep | 65 | 94 | keep | URL and encoding APIs (1); State outside the arguments (globals, environment) (1) |
| 2 | `site/release/src/components/layout/` | keep | 134 | 82 | keep | Date parsing (1); Clock and random numbers (1) |
| 3 | `site/release/src/components/blocks/changelog-section/` | keep | 32 | 100 | keep | - |
| 4 | `site/release/src/app/(pages)/` | keep | 43 | 100 | keep | Async and promises (2) |

## npm dependencies

| Package | Units | Rust | Fit | Note |
| --- | ---: | --- | --- | --- |
| `vite` | 1 | - | none | Dev server or UI framework: keep in JS. |
| `electron` | 3 | ? | unknown |  |
| `clsx` | 2 | ? | unknown |  |
| `tailwind-merge` | 2 | ? | unknown |  |
| `@electron-toolkit/utils` | 1 | ? | unknown |  |
| `@ghostery/adblocker-electron` | 1 | ? | unknown |  |
| `@tailwindcss/vite` | 1 | ? | unknown |  |
| `@untitledui/icons` | 1 | ? | unknown |  |
| `@vitejs/plugin-react` | 1 | ? | unknown |  |
| `electron-updater` | 1 | ? | unknown |  |
| `pdfjs-dist` | 1 | ? | unknown |  |
| `playwright` | 2 | chromiumoxide | partial | drives Chrome over CDP; the page API differs |

## Blocked

- `scripts/`: `vite` has no Rust equivalent.

## Risk guide

- **String offsets and slicing** (High): Rust slices strings at UTF-8 byte offsets that fall on character boundaries. Convert offsets from the source's indexing units as needed and test with non-ASCII text.
- **Regex features the `regex` crate lacks** (High): Lookaround, backreferences and the `y` flag are not in the `regex` crate. Use `fancy-regex` for those patterns, or rewrite them, and test them on non-ASCII text: `\w`, `\b` and case-insensitive matching differ between engines even where a pattern compiles. JS `/i` without `u` never matches a non-ASCII letter to an ASCII one, Rust `(?i)` does (`ſ` matches `s`, the Kelvin sign `K` matches `k`): write `(?i-u)` or compare with `eq_ignore_ascii_case`.
- **Regexes built at runtime** (High): Patterns come from data or config, in the original language's regex syntax. Rust regex syntax differs, so user-visible behavior can change. Pin it with tests on real patterns.
- **Dynamic typing** (Medium): Values whose shape is checked at runtime need an explicit Rust enum or `serde_json::Value`.
- **Insertion-ordered maps and object keys** (Medium): JS Map, Set and object keys keep insertion order. `HashMap` does not: use `indexmap` wherever order reaches output. With serde_json's `preserve_order`, `Map::remove` swaps the last key into the hole: use `shift_remove` for JS `delete`. Sort with `js::sort` when a comparator can return NaN: the order then depends on V8's algorithm.
- **Exceptions** (Low): Represent source exceptions with `Result`. Preserve the original exception type and message when errors cross the bridge.
- **Async and promises** (Medium): Promises become futures. Bridge with napi-rs `async fn` or `wasm-bindgen-futures`, or keep the async shell in JS and port the sync core.
- **Class inheritance** (Medium): Class hierarchies become traits plus composition; `instanceof` checks become enums.
- **Reflection and prototypes** (Medium): Proxy, Reflect, Symbol and prototype tricks need a redesign, not a translation.
- **Callback-shaped APIs** (Medium): Function-typed parameters and methods cross the bridge on every call. Keep boundaries coarse: pass data in, get data out.
- **Number semantics** (Low): JS numbers are f64; bitwise ops truncate to i32; parseInt is lenient. Pick Rust integer types deliberately. Printing differs: `${n}` gives `1e+21`, `1e-7` and `0` for -0 where Rust's `{}` does not, so use `js::number_to_string`. `Math.round` rounds halves up (-2.5 gives -2), Rust's `round` away from zero: use `js::math_round`. `toFixed` rounds exact halves up ((2.5).toFixed(0) is "3"), Rust's `{:.0}` to even.
- **JSON round-trips** (Low): JSON.stringify key order and number formatting must match `serde_json` output if the result is user-visible.
- **Clock and random numbers** (Low): Results that depend on the time or on random numbers differ on every run, so a plain recording cannot pin them down. Record with `record --pin-clock` (TS/JS with the napi bridge, Python): `Date.now()`, `new Date()` and `Math.random` (`time.time`, `datetime.now` and `random`) then return fixed values during record, diff and gate, and the port reads the same ones from `src/port/pinned.rs` (`now_ms()`, `random()`, a documented mulberry32). Or pass the time and the seed in as parameters.
- **Intl and locale-aware strings** (High): `Intl.Segmenter`, `Intl.Collator`, `normalize` and the `toLocale*` methods run on the engine's ICU data. ICU4X (`icu_segmenter`, `icu_collator`, `icu_normalizer`) covers them, but engines still differ at the edges: V8 splits a katakana compound such as "ドラゴンクエスト" with its CJK dictionary where ICU4X keeps it whole. Record CJK, Thai and accented inputs, and list a difference you accept in `known-diffs.jsonl`.
- **Date parsing** (High): `Date.parse` and `new Date(string)` accept implementation-defined formats: V8 takes `Wed, 25 Nov 2026 10:00:00 GMT`, `May 1, 21` and `Wed Sep 1 2021 08:43:51 (Coordinated Universal Time)`, rolls `2026-02-30` over to 2 March, and reads a date-time without a zone in local time. No crate parses the same set. Port the formats the data really holds, and test them with a generator of date strings, not only the recorded cases: dates inside other encodings rarely come out of `record` or `fuzz`.
- **URL and encoding APIs** (Medium): `new URL` and `URLSearchParams` follow the WHATWG URL standard: the `url` crate does too (`host` with a default port dropped, IDNA to Punycode, `query_pairs` for `searchParams`). `atob` validates its input before decoding, `TextDecoder` replaces bad UTF-8 and drops a leading BOM, `btoa` takes Latin-1: port each exactly, and record malformed inputs.
- **State outside the arguments (globals, environment)** (Medium): A function that reads or changes a module, package or global variable, or reads the environment, does not depend on its arguments alone: a port owns a second copy of the variable (other code of the source module no longer sees its changes) and a recording holds this machine's value. `bridge` keeps such an export in the source language; port it together with the state, or pass the state in as a parameter.

## Whole app

Shape: **server**.

| Entry point | Kind | Found from |
| --- | --- | --- |
| `native/web-bridge-linux/bridge.mjs` | server | `createServer(` at native/web-bridge-linux/bridge.mjs:163 |
| `scripts/gallery-capture.mjs` | server | `createServer(` at scripts/gallery-capture.mjs:111 |
| `scripts/release.mjs` | cli | `#!/usr/bin/env node` at scripts/release.mjs:1 |

### Every dependency

| Dependency | Declared | Used by | Rust | Fit | Note |
| --- | --- | --- | --- | --- | --- |
| `vite` | no | 1 | - | none | Dev server or UI framework: keep in JS. |
| `lucide-react` | yes | 6 | ? | unknown |  |
| `electron` | no | 3 | ? | unknown |  |
| `tailwind-merge` | yes | 3 | ? | unknown |  |
| `class-variance-authority` | yes | 2 | ? | unknown |  |
| `clsx` | yes | 2 | ? | unknown |  |
| `next` | yes | 2 | ? | unknown |  |
| `next-themes` | yes | 2 | ? | unknown |  |
| `pdfjs-dist` | no | 2 | ? | unknown |  |
| `@base-ui/react` | no | 1 | ? | unknown |  |
| `@electron-toolkit/utils` | yes | 1 | ? | unknown |  |
| `@fontsource-variable/inter` | no | 1 | ? | unknown |  |
| `@ghostery/adblocker-electron` | yes | 1 | ? | unknown |  |
| `@phosphor-icons/react` | no | 1 | ? | unknown |  |
| `@tailwindcss/vite` | no | 1 | ? | unknown |  |
| `@untitledui/file-icons` | yes | 1 | ? | unknown |  |
| `@untitledui/icons` | no | 1 | ? | unknown |  |
| `@vitejs/plugin-react` | no | 1 | ? | unknown |  |
| `dockview-react` | yes | 1 | ? | unknown |  |
| `electron-updater` | yes | 1 | ? | unknown |  |
| `motion` | yes | 1 | ? | unknown |  |
| `radix-ui` | yes | 1 | ? | unknown |  |
| `react-aria-components` | no | 1 | ? | unknown |  |
| `react-dom` | yes | 1 | ? | unknown |  |
| `gray-matter` | yes | 0 | ? | unknown |  |
| `koffi` | yes | 0 | ? | unknown |  |
| `next-mdx-remote-client` | yes | 0 | ? | unknown |  |
| `react` | yes | 0 | ? | unknown |  |
| `playwright` | no | 2 | chromiumoxide | partial | drives Chrome over CDP; the page API differs |

### Pieces, in port order

- wave 0: `docs/ui/reference/ds2/` (27 lines)
- wave 0: `native/web-bridge-linux/` (977 lines)
- wave 0: `scripts/` (1078 lines)
- wave 0: `site/landing/` (527 lines)
- wave 0: `site/release/src/lib/` (105 lines)
- wave 0: `src/main/net/` (84 lines)
- wave 0: `src/renderer/src/import/` (127 lines)
- wave 0: `src/renderer/src/lib/` (19 lines)
- wave 0: `src/shared/` (2513 lines)
- wave 1: `site/release/src/assets/data/` (29 lines)
- wave 1: `src/main/ndi/` (195 lines)
- wave 1: `src/main/updater/` (221 lines)
- wave 1: `src/preload/` (158 lines)
- wave 1: `src/renderer/src/components/icons/` (261 lines)
- wave 2: `src/main/omt/` (1104 lines)
- wave 3: `src/main/`, `src/main/import/`, `src/main/slideshow/`, `src/main/web/`, tangled: one piece (11491 lines)

### Decisions for the user

**D1** (shape): The app is a server, entered through native/web-bridge-linux/bridge.mjs, scripts/gallery-capture.mjs, scripts/release.mjs. Port every entry point, in that shape?

> Yes: an axum front door (`app front-door`) takes the server over first

**D2** (error text): `app replay` compares the original's error messages (error bodies) byte for byte. Is their exact wording part of the contract (scripts or users match on it)?

> Keep it exact (the default) when anything reads the messages; otherwise record with `--error-bodies status-only`, so a case that fails with the original's exit code or status passes on other wording

**D3** (desktop shell): This is an Electron app. Its main process is Node code that can move to Rust; its windows are web pages. Port the main-process logic and keep the web UI?

> Yes: port the main process piece by piece and keep the renderer as it is. Whether the UI later moves to Tauri (the same web UI on a Rust backend) is a separate choice, made once the logic is Rust

**D4** (keep site/release/src/app/): site/release/src/app/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D5** (keep site/release/src/app/(pages)/): site/release/src/app/(pages)/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D6** (keep site/release/src/assets/svg/): site/release/src/assets/svg/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D7** (keep site/release/src/components/): site/release/src/components/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D8** (keep site/release/src/components/badge-accordion/): site/release/src/components/badge-accordion/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D9** (keep site/release/src/components/blocks/changelog-section/): site/release/src/components/blocks/changelog-section/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D10** (keep site/release/src/components/blocks/cta-section/): site/release/src/components/blocks/cta-section/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D11** (keep site/release/src/components/blocks/download-section/): site/release/src/components/blocks/download-section/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D12** (keep site/release/src/components/blocks/faq-section/): site/release/src/components/blocks/faq-section/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D13** (keep site/release/src/components/blocks/hero-section/): site/release/src/components/blocks/hero-section/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D14** (keep site/release/src/components/layout/): site/release/src/components/layout/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D15** (keep site/release/src/components/timeline/): site/release/src/components/timeline/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D16** (keep site/release/src/components/ui/): site/release/src/components/ui/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D17** (keep src/renderer/src/): src/renderer/src/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D18** (keep src/renderer/src/components/icons/custom/): src/renderer/src/components/icons/custom/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D19** (keep src/renderer/src/components/ui-v2/foundations/): src/renderer/src/components/ui-v2/foundations/ stays in the source language (UI code: keep in the original language). What replaces it in the Rust app, or does it stay outside?

> Keep it outside the Rust app, behind the front door, and decide its replacement once the rest is Rust

**D20** (blocked scripts/): scripts/ is blocked: `vite` has no Rust equivalent. Rework that part in Rust, or keep the unit outside?

> Research the blocker first; then port it with the piece that uses it

**D21** (dependency vite): No crate does what vite does (used by 1 unit; Dev server or UI framework: keep in JS). Reimplement what the app uses, or drop the feature?

> Reimplement only the part the app uses, proved by its recorded cases

**D22** (dependency lucide-react): Which crate replaces lucide-react (used by 6 units)?

> Research it against primary sources into rust/research/lucide-react.md before porting what uses it

**D23** (dependency electron): Which crate replaces electron (used by 3 units)?

> Research it against primary sources into rust/research/electron.md before porting what uses it

**D24** (dependency tailwind-merge): Which crate replaces tailwind-merge (used by 3 units)?

> Research it against primary sources into rust/research/tailwind-merge.md before porting what uses it

**D25** (dependency class-variance-authority): Which crate replaces class-variance-authority (used by 2 units)?

> Research it against primary sources into rust/research/class-variance-authority.md before porting what uses it

**D26** (dependency clsx): Which crate replaces clsx (used by 2 units)?

> Research it against primary sources into rust/research/clsx.md before porting what uses it

**D27** (dependency next): Which crate replaces next (used by 2 units)?

> Research it against primary sources into rust/research/next.md before porting what uses it

**D28** (dependency next-themes): Which crate replaces next-themes (used by 2 units)?

> Research it against primary sources into rust/research/next-themes.md before porting what uses it

**D29** (dependency pdfjs-dist): Which crate replaces pdfjs-dist (used by 2 units)?

> Research it against primary sources into rust/research/pdfjs-dist.md before porting what uses it

**D30** (dependency @base-ui/react): Which crate replaces @base-ui/react (used by 1 unit)?

> Research it against primary sources into rust/research/@base-ui-react.md before porting what uses it

**D31** (dependency @electron-toolkit/utils): Which crate replaces @electron-toolkit/utils (used by 1 unit)?

> Research it against primary sources into rust/research/@electron-toolkit-utils.md before porting what uses it

**D32** (dependency @fontsource-variable/inter): Which crate replaces @fontsource-variable/inter (used by 1 unit)?

> Research it against primary sources into rust/research/@fontsource-variable-inter.md before porting what uses it

**D33** (dependency @ghostery/adblocker-electron): Which crate replaces @ghostery/adblocker-electron (used by 1 unit)?

> Research it against primary sources into rust/research/@ghostery-adblocker-electron.md before porting what uses it

**D34** (dependency @phosphor-icons/react): Which crate replaces @phosphor-icons/react (used by 1 unit)?

> Research it against primary sources into rust/research/@phosphor-icons-react.md before porting what uses it

**D35** (dependency @tailwindcss/vite): Which crate replaces @tailwindcss/vite (used by 1 unit)?

> Research it against primary sources into rust/research/@tailwindcss-vite.md before porting what uses it

**D36** (dependency @untitledui/file-icons): Which crate replaces @untitledui/file-icons (used by 1 unit)?

> Research it against primary sources into rust/research/@untitledui-file-icons.md before porting what uses it

**D37** (dependency @untitledui/icons): Which crate replaces @untitledui/icons (used by 1 unit)?

> Research it against primary sources into rust/research/@untitledui-icons.md before porting what uses it

**D38** (dependency @vitejs/plugin-react): Which crate replaces @vitejs/plugin-react (used by 1 unit)?

> Research it against primary sources into rust/research/@vitejs-plugin-react.md before porting what uses it

**D39** (dependency dockview-react): Which crate replaces dockview-react (used by 1 unit)?

> Research it against primary sources into rust/research/dockview-react.md before porting what uses it

**D40** (dependency electron-updater): Which crate replaces electron-updater (used by 1 unit)?

> Research it against primary sources into rust/research/electron-updater.md before porting what uses it

**D41** (dependency motion): Which crate replaces motion (used by 1 unit)?

> Research it against primary sources into rust/research/motion.md before porting what uses it

**D42** (dependency radix-ui): Which crate replaces radix-ui (used by 1 unit)?

> Research it against primary sources into rust/research/radix-ui.md before porting what uses it

**D43** (dependency react-aria-components): Which crate replaces react-aria-components (used by 1 unit)?

> Research it against primary sources into rust/research/react-aria-components.md before porting what uses it

**D44** (dependency react-dom): Which crate replaces react-dom (used by 1 unit)?

> Research it against primary sources into rust/research/react-dom.md before porting what uses it

**D45** (dependency gray-matter): Which crate replaces gray-matter (declared, no unit imports it)?

> Research it against primary sources into rust/research/gray-matter.md before porting what uses it

**D46** (dependency koffi): Which crate replaces koffi (declared, no unit imports it)?

> Research it against primary sources into rust/research/koffi.md before porting what uses it

**D47** (dependency next-mdx-remote-client): Which crate replaces next-mdx-remote-client (declared, no unit imports it)?

> Research it against primary sources into rust/research/next-mdx-remote-client.md before porting what uses it

**D48** (dependency react): Which crate replaces react (declared, no unit imports it)?

> Research it against primary sources into rust/research/react.md before porting what uses it

**D49** (dependency playwright): playwright maps to chromiumoxide only in part (used by 2 units; drives Chrome over CDP; the page API differs). Use it?

> Use chromiumoxide, and record cases for the behavior it does not cover

**D50** (tangled units): src/main/, src/main/import/, src/main/slideshow/, src/main/web/ import each other (11491 lines). Port them as one piece?

> Yes: one piece in wave 3, no glue between its parts

