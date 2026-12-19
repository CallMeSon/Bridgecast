# Rust migration plan: rust-proto (TypeScript/JavaScript)

1 package, 204 source files (57285 lines), 193 test files, 199 UI files, grouped into 16 units.

> Planned: the published code (packages not marked private, from their entry files). Left out: unpublished packages: `bridgecast-release-site` (29 files); demo, docs and example code: `docs/` (2 files). `--package`, `--include` and `--exclude` choose what is planned.

| Ready | Caution | Blocked | Keep in source language |
| ---: | ---: | ---: | ---: |
| 5 | 7 | 1 | 3 |

## Start here

Check runtime dependencies and side effects before porting. Priority combines readiness, loops, tests and size. Test counts show direct runtime imports.

| # | Unit | Status | Next step | Lines | Priority | Readiness | Tests | Bridge | Main risks |
| ---: | --- | --- | --- | ---: | ---: | ---: | ---: | --- | --- |
| 1 | `src/renderer/src/import/` | ready | review | 127 | 67 | 81 | 2 | napi-rs | String offsets and slicing (1); Async and promises (14); Callback-shaped APIs (2) |
| 2 | `src/shared/` | caution | review | 2513 | 22 | 0 | 35 | napi-rs | Regex features the `regex` crate lacks (17); String offsets and slicing (16); Intl and locale-aware strings (1) |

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

- `src/renderer/src/import/`: Pick 1 of 2: priority 67, readiness 81, 127 lines, status ready. Runtime wave 0. Review the flagged boundaries before recording.
  - No Rust crate is known for `pdfjs-dist`: find one, or port it first.
  - 2 of 4 exports cannot cross the bridge as declared: `bridge` keeps them in the original and says why.
  - Look at `src/renderer/src/import/pdf.ts:34`.
- `src/shared/`: Pick 2 of 2: priority 22, readiness 0, 2513 lines, status caution. Runtime wave 0. Review the flagged boundaries before recording.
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
- `scope`: `bridgecast` is planned as a whole package: it imports code by computed names.
  - Which files of `bridgecast` are its public API: read its package.json and build config, then narrow the plan with `--include`.

## Order by package

The full import wave includes type-only dependencies. Use the runtime plan under Start here for port order.

### 1. bridgecast (`.`, node, 193 test files)

| Full import wave | Unit | Status | Lines | Readiness | Bridge | Main risks |
| ---: | --- | --- | ---: | ---: | --- | --- |
| 0 | `src/renderer/src/components/icons/custom/` | keep | 37 | 100 | keep | - |
| 0 | `src/renderer/src/components/ui-v2/foundations/` | keep | 21 | 100 | keep | - |
| 0 | `src/renderer/src/lib/` | ready | 19 | 98 | napi-rs | Callback-shaped APIs (1) |
| 0 | `src/main/net/` | caution | 84 | 95 | napi-rs | Callback-shaped APIs (6); Insertion-ordered maps and object keys (1) |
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

## npm dependencies

| Package | Units | Rust | Fit | Note |
| --- | ---: | --- | --- | --- |
| `vite` | 1 | - | none | Dev server or UI framework: keep in JS. |
| `electron` | 3 | ? | unknown |  |
| `@electron-toolkit/utils` | 1 | ? | unknown |  |
| `@ghostery/adblocker-electron` | 1 | ? | unknown |  |
| `@tailwindcss/vite` | 1 | ? | unknown |  |
| `@untitledui/icons` | 1 | ? | unknown |  |
| `@vitejs/plugin-react` | 1 | ? | unknown |  |
| `clsx` | 1 | ? | unknown |  |
| `electron-updater` | 1 | ? | unknown |  |
| `pdfjs-dist` | 1 | ? | unknown |  |
| `tailwind-merge` | 1 | ? | unknown |  |
| `playwright` | 1 | chromiumoxide | partial | drives Chrome over CDP; the page API differs |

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
