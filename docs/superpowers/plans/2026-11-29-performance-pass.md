# Performance pass: leaks and idle cost

Date: 2026-11-29. Status: Tasks 1-7 committed; results and open items in `docs/superpowers/notes/2026-11-29-performance-pass.md`.

Sources (read-only audits and a 14-minute soak on Windows, 2026-11-29; copies of the reports are kept outside the repo, the IDs below refer to them):
- Main process audit: M1-M7 (+ 10 low).
- Renderer audit: R1-R9.
- Output pipeline audit: O1-O11.
- Soak: 1032 takes, fake engine and fake OMT/NDI senders. Only one confirmed leak: every video take leaks a `<video>` per window (~149 DOM nodes, 24 listeners, ~0.9 MB total per take). PDF takes, Black/KV, popovers and Settings showed no growth. Static slide: ~2% of a core with network outputs off, ~5.8% with OMT/NDI on.

## Global constraints

- Rule everywhere stays: never black, never desktop. No change may drop a frame on air or blank an output; a fallback still holds the last good frame.
- No behavior change visible to the operator, except less CPU, RAM and stalls.
- Each task: a failing test first where the logic can be isolated (Vitest node env, no jsdom; extract plain `.ts` modules), the relevant e2e suite green, `npm run typecheck`, no new lint errors.
- Workers: sonnet, effort medium; escalate to opus after a failed review. One commit per task. Do not touch the dark palette.
- Measure before/after with the soak script (copied into `e2e/soak.mjs` in Task 1) for every task that claims a gain.

## Tasks, in order

### Task 1: Video take leak (confirmed, high)
- [x] Done (`6f5db6c`)
`createMediaElementSource` in `src/renderer/src/output-audio.ts:276` and the video layer in `SlideLayers.tsx:426`: each take creates a `<video>` and a source node that are never released (the element stays referenced by the audio graph). Release on layer unmount: pause, `removeAttribute('src')`, `load()`, disconnect the source node, drop map entries; or reuse one element/source per layer slot. Also prune SlideLayers bookkeeping (R7/O11).
Proof: add `e2e/soak.mjs` (short mode: 100 video takes) asserting DOM nodes and listeners (CDP `Memory.getDOMCounters`) stay flat within a small margin in operator, HDMI and offscreen windows.

### Task 2: Cost of one Program change (high)
- [x] Done (`c2d1dc3`)
- M1/O10: `deck.json` is re-read synchronously ~5x per Program change (per frame during zoom/pan). Add an in-memory deck meta cache in `library.ts`, invalidated by every library write path; reads go through it.
- R1: every Program action re-renders the whole operator tree twice. Find the double source (broadcast + local state, or two setState per action), make it one; memo the heavy subtrees (library list, slide strip, panels) on the props they use.
- M4: send `setLive`/`setMuted` to the web helper only for pages whose value changed.
Proof: unit test for the cache invalidation; a counter in e2e (render count or fs read count via a test hook) before/after a zoom/pan burst.

### Task 3: Output pipeline idle cost (high)
- [x] Done (`455577c`; frame clock `dd4eea7`)
- O1: a static slide is encoded and sent at full fps even with zero receivers. Skip the send when the sender has no connections (NDI `NDIlib_send_get_no_connections`, OMT equivalent; check both libraries' docs). Do not lower fps for connected receivers in this task.
- O4: stop the offscreen paint loop while no target can send (all failed or gave up); restart on the next start.
- O2: reuse frame buffers instead of a new full-canvas bitmap plus a crop copy per paint.
- O3: bound the main-to-worker queue (drop oldest video frame, keep audio ordered with a cap) and log once when dropping.
Proof: fake binding tests for no-connection skip and bounded queue; soak idle CPU with OMT/NDI on, before/after.

### Task 4: Main-thread stalls during the show (high/medium)
- [x] Done (`f095264`; black frames after a Canvas change `e9c29ca`)
- M2: imports use `copyFileSync` for videos/PPTX; switch to async streaming copy so heartbeats (3000 ms) cannot trip a false hang.
- M5, M3/O6: thumbnails and web snapshot PNG encode run synchronously on main at take time; defer them off the take path (queue after the take, yield between slides).
- M7: helper replies reassembled in quadratic time; collect chunks and concat once.
- M6: supervisor can start the web helper twice; guard the start so a second start waits for or reuses the first, and kill an orphan it started.
Proof: unit tests for the reassembly and the start guard; e2e import of a large file while a heartbeat is watched.

### Task 5: Renderer idle work (medium)
- [x] Done (`2aee95b`)
- R2: suspend the AudioContext when nothing can play, resume on demand; stop the 25 Hz meter tick at silence (resume on signal).
- R3/O9: stream layers copy a full frame to a canvas ~6x/s per window; copy only when Freeze or a fallback needs the still, at the lowest rate that keeps "hold the last good frame" true.
- R5: cancel pending pdf.js render tasks on resize and debounce the size step.
- R8: MediaBar stops ticking after the clip ends.
- O5: request window sources with `thumbnailSize: {width: 0, height: 0}` where thumbnails are thrown away.
Proof: unit tests where extracted; soak idle CPU per process before/after.

### Task 6: Low items
- [x] Done (`4a0e3cc`; O7 skipped as risky)
R4 (stream PDF import pages instead of one big IPC message), R6 (OMT tap AudioWorklet left behind), R9 (KV tile decodes full-size image; use a thumbnail). O7 (throttle off-air web decks) only after checking the web ready gate still works; skip if risky.

### Task 7: Final soak and docs
- [x] Done (soak, note, field checks; main CPU drift and renderer memory growth stay open)
Re-run the full soak (15 min) and the idle run; record before/after in `docs/superpowers/notes/2026-11-29-performance-pass.md`. Add field checks for the Windows-only paths (real PowerPoint, WebView2, real OMT/NDI) to `docs/test-checklist.md`.

## Open items not in this pass

- Main CPU drifting 1.7% to 6.8% of a core on a static slide after the soak: cause not found; re-measure after Tasks 1-3.
- Web decks, real engines and real OMT/NDI encoders were not measured.
