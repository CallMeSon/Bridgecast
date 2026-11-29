Task: research and measure why several web decks (browser views) in Bridgecast use too much RAM, and recommend how to cut it. Research and measurement only: do not change production code or commit, except a measurement script in your scratchpad.

User report (Indonesian, translated): "When I make more than one browser view it seems to open more than one browser process, so it eats too much RAM. Is there a way to use one browser and open the pages under the same parent, like Claude Desktop, so it is not heavy?"

Workspace: current worktree (branch `CallMeSon/dev`, C:\Users\PC\orca\workspaces\ppt-share\dev), Windows 11. Read CLAUDE.md (section "Web decks") first.

What is known:
- Windows uses `WebView2PageBackend` with `native/web-bridge` (C# net48). native/web-bridge/Bridge.cs:221 `Environment(profile)` already keeps one CoreWebView2Environment (one browser process) per profile folder; each page gets its own PageWindow/controller.
- Fallback / Linux / macOS: `ElectronPageBackend` (src/main/web/electron-page-backend.ts), one hidden BrowserWindow per page, captured with tab capture.
- Each page is captured (desktopCapturer or tab capture) and its sound comes via a PCM pipe; pages must keep rendering while not focused (flags in Bridge.cs:228).

Questions to answer with evidence:
1. Process tree and RAM per process for 1, 2, 3 and 4 web decks (same profile and, if the app allows, different profiles), with the real WebView2 helper (`npm run build:web-bridge:win` if needed, then `npm run dev` or a Playwright script like e2e/web-bridge-real) and with `PPT_WEB_BACKEND=electron`. Count msedgewebview2.exe / electron processes by type (browser, gpu, renderer, utility, crashpad) and private working set. Which part grows per page: renderers, extra browser processes, GPU, capture, Bridgecast's own windows (monitor/preview tiles per deck)?
2. Does any path create more than one browser process for the same profile (e.g. different environment options, different profile per deck, helper restarts leaving orphans, the Chrome-on-Linux path)? Check how `profileOf(deckId)` in src/main/web/web-host.ts picks profiles.
3. What do Claude Desktop / Chromium-based apps actually do: confirm that pages sharing one browser process still get one renderer per site (site isolation) and what the real per-page cost is.
4. Options to cut RAM, each with estimated saving, risk to the product rules (never black, never desktop, HOLD keeps last good frame, sound per page, Google sign-in) and effort: e.g. WebView2 `CoreWebView2.MemoryUsageTargetLevel = Low` for pages not on air or preview; `TrySuspendAsync` for pages not needed (and how resume interacts with capture/HOLD); browser args such as `--renderer-process-limit`, `--process-per-site`, disabling site isolation (security cost); closing/lazy-opening pages of decks that are not in the current event or not near air; lower capture resolution/frame rate for monitor tiles; sharing one Electron session/partition. Check current WebView2 and Electron docs (Context7 or official docs) before claiming an API exists.

Watch machine memory: another worker may be running a soak in this worktree. Before each measurement check free memory (keep at least 4 GB free) and never run two Electron apps at once; if the soak is running (`Get-Process electron`), do the code/doc research first and measure after it ends. Close everything you started.

If the cause or a good option is hard to pin down after one measurement pass, say so plainly in the report; the coordinator will move the work to a stronger model.

Deliverable: a report with the measurement table, the answer to each question, and a ranked recommendation (smallest change with the biggest saving first). Also write it to docs/superpowers/notes/2026-11-29-web-deck-ram.md (Indonesian, like the other notes) but do not commit it.
