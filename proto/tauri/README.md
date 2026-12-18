# Bridgecast Tauri 2 + Rust Prototype

Prototype evaluating a Tauri 2 + Rust core while reusing Bridgecast's unmodified React renderer (`src/renderer/`) and existing C# helpers (`ppt-bridge`, `web-bridge`, `key-bridge`).

See [`REPORT.md`](REPORT.md) for full side-by-side benchmarks against the 2026-12-16 Electron baseline, answers to all 5 evaluation questions, migration sizing (`analysis/plan.md`), build metrics, and the Go / No-Go recommendation.

## Layout

- `.cargo/config.toml` — Shared Cargo target directory (`C:/Users/PC/.cache/bridgecast-target`) outside git workspaces.
- `crates/program-rs/` — Rust port of `src/shared/program.ts` generated and gated with `rust-anything` (2,193/2,193 recorded cases + 127/127 `program.test.ts` pass).
- `src/` — Minimal Tauri `window.api` adapter (`tauri-api.ts`), Windows custom protocol URL shim (`ipc-tauri.ts`), and WebView2 `StreamLayer` (`TauriStreamLayer.tsx`) mounting `src/renderer/src/main.tsx` unmodified.
- `src-tauri/` — Tauri 2 Rust core: `program-rs` state reducer, `slide://` custom protocol with HTTP byte-range streaming, `libloading` OMT sender (`libomt.dll`/`libvmx.dll`), WGC / `CapturePreview` / Rust-render capture pipelines, `ppt-bridge`/`web-bridge`/`key-bridge` JSON-line clients, and localhost benchmark control endpoint.
- `scripts/` — `prepare-media.py` (real media from `C:/bridgecast-test-media/`), `anim.html` (issue #109 30 fps canvas), `bench.py` (3×60s / 3×20s harness), `clean-rust.mjs` (`npm run clean:rust`).
- `analysis/` — `rust-anything analyze` outputs (`plan.md`, `whole-app-plan.md`).

## Quick Start (Windows)

```powershell
# Prepare decks from C:/bridgecast-test-media/
python proto/tauri/scripts/prepare-media.py

# Install JS deps (only @tauri-apps/api + @tauri-apps/cli) & build release + NSIS
cd proto/tauri
npm install
$env:CARGO_TARGET_DIR = 'C:\Users\PC\.cache\bridgecast-target'
npm run tauri:build

# Run unit tests against the Rust reducer
npm run test:program-rs

# Run benchmark suite (fast 1x5s smoke, or full 3x60s)
python scripts/bench.py --seconds 5 --runs 1 --smooth-seconds 5
python scripts/bench.py --seconds 60 --runs 3 --smooth-seconds 20

# Clean stale Cargo build artifacts
npm run clean:rust
```
