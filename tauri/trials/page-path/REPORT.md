# From the web page to the screen: four ways, measured

28 December 2026, from `c6fcfc21`. Throwaway trial, nothing is built into the app.

**Proposal: replace the JPEG stream with raw pictures in WebView2 shared memory, drawn on a plain
2D canvas (`shared-2d`), for web pages and PowerPoint together. Decide after the run on this PC.**
On GitHub it follows a click sooner, loses fewer pictures and keeps small text exact. It does not
save memory there, and at 4K it uses more processor than today, while showing more pictures.

## The ways

| Way | Result |
| --- | --- |
| 1. JPEG stream (today) | Works. Baseline. |
| 2. Live window mirror (DWM) | **Out.** By far the cheapest, but it cannot live with our layers and the network output together. |
| 3. Raw pictures in shared memory | **Works.** Two ways to draw them were measured: 2D canvas and WebGL. |
| 4. Capture track in WebView2 | **Out.** It asks the user. |

### Why the mirror is out
- In our own output window the mirror lies above everything the page draws. With a magenta layer
  switched on, as Black or a KV would be, the output still showed the web page.
- In a window of its own below a see-through output window, our layer covers it and the display is
  right. But a capture of the output window then sees black where the page is, so the network output
  loses the page.
- Windows takes only a rectangle and an opacity for a mirror, so it cannot have the monitor's round
  corners. Its half opacity works, so a Fade would have been possible.
- Not tried, because the way was already out: two displays with other scaling, Freeze and HOLD.

### Why the capture track is out
Chromium has a switch that picks a window by its title. With it, WebView2 still opened "Choose what
to share" on the display, over the output, with an empty list. With the page window on the display
instead of parked, the request also never got an answer. WebView2's own event for this
(`ScreenCaptureStarting`) can allow or refuse a capture, not choose the window.

## Numbers from GitHub

The moving page of issue 109 (about 30 pictures a second), one output window and one 960x540 monitor
window, both off every display. Middle value, lowest and highest in brackets. 1080p: 6 runs on 6
runners. 4K: 2 runs on 2 runners. Within a runner all ways ran one after the other, in changing order.

**1920x1080**

| | JPEG, today | Shared, 2D canvas | Shared, WebGL | Mirror (floor) |
| --- | --- | --- | --- | --- |
| Processor, app and helpers | 45 % (42 to 46) | 35 % (29 to 50) | 62 % (52 to 75) | 5 % (4 to 8) |
| Private memory | 305 MB (303 to 310) | 324 MB (320 to 325) | 366 MB (362 to 370) | 274 MB (271 to 279) |
| Page pictures shown per second | 14 (10 to 21) | 24 (23 to 25) | 25 (22 to 26) | 29 (29 to 29) |
| Pictures lost in 20 s | 52 % (32 to 67) | 22 % (17 to 25) | 16 % (12 to 29) | 4 % (3 to 5) |
| Click to changed output | 235 ms (179 to 292) | 103 ms (75 to 156) | 171 ms (127 to 230) | 44 ms (30 to 51) |
| Of that, added after the page itself | 193 ms (125 to 234) | 54 ms (38 to 83) | 94 ms (69 to 143) | 2 ms (-2 to 4) |
| Small text, pixels clearly off | 28.6 % | 0, identical | 0, identical | 0, identical |

**3840x2160**

| | JPEG, today | Shared, 2D canvas | Shared, WebGL | Mirror (floor) |
| --- | --- | --- | --- | --- |
| Processor, app and helpers | 67 % | 83 % | 83 % | 27 % |
| Private memory | 418 MB | 509 MB | 738 MB | 323 MB |
| Page pictures shown per second | 3 | 11 | 6 | 23 |
| Pictures lost in 20 s | 87 % | 42 % | 60 % | 0.3 % |
| Click to changed output | 1356 ms | 547 ms | 873 ms | 188 ms |

### How to read them
- **These runners have 4 processor threads and no graphics card.** The processor draws the pages, the
  canvases and Windows' own picture. That weighs on the shared ways most, which hand their picture to
  the graphics side. Neither the size of the saving nor the lost pictures carry over to a real PC.
- Today's way costs the app itself 23.5 % (pressing JPEG); shared memory costs it 4.7 %. The rest of
  the shared way is the browser drawing (24 %), the part a graphics card takes over.
- At 1080p shared memory shows 24 pictures a second for 35 %, JPEG 14 for 45 %. At 4K the higher
  processor use buys almost four times the pictures.
- **The shared pictures come on top of the memory above**, which counts private memory only: three
  places, 24 MB at 1080p and 95 MB at 4K.
- Where the 2D canvas loses pictures (second round, three 1080p runs): of about 600 page pictures
  554 to 592 were captured, none waited for a free place, and all but one of them were drawn on the
  canvas. 460 to 479 were then seen in the output. So most of the loss is the browser bringing the
  canvas to the window on a busy runner, not the hand-over.
- The counting itself also captures the output, which costs a runner pictures, equally for all ways.
- Processor use is counted in cycles. Windows' usual figure is counted by timer tick and showed
  0.2 to 0.6 % for the mirror runs that really cost 4 to 8 %. Older reports used that figure: do not
  compare them.
- The text is compared with the page's own snapshot. "Clearly off" is more than 24 of 255 in a colour.

## What is proven for the shared way
- A layer of the page (as Black or a KV is) covers it.
- Round corners work, by CSS.
- The network output sees it: every output number here was read the way the network output reads.
- A page that changes from 1920x1080 to 1280x720 is followed, buffer and canvas, once the capture
  itself gives the new size. The trial restarted the capture for that; issue 225 is the real fix.

Not tried: Fade, Freeze and HOLD (on a canvas, stop drawing and the last picture stays; the app's
stills and PDF pages already are canvases), pop-out windows, Prepare, PowerPoint itself, a second
display with other scaling, a real site.

## Proposal
**Which way:** shared memory with a 2D canvas. WebGL is dropped: more processor and memory here, and
a shader of its own to keep.

**For PowerPoint too.** It uses the same `FrameHub` and the same `StreamLayer`. One way for both is
less code than two. PowerPoint was not measured here.

**What it replaces:** `encode_bgra_jpeg`, the local picture server in `slideshow/frames.rs` with its
address and token, and the `<img>`, its reconnects and its copied still in `TauriStreamLayer.tsx`.
What stays: one capture per deck, its release when idle, and "first picture opens the ready gate".

**Size (estimate, not counted from code):** about 230 lines out, 260 in, tests included. New are the
hand-over to each window on its own thread, three places with an answer from each window, and the
canvas. `e2e/tauri-stream.mjs` feeds the app a JPEG stream today and needs another feed. No new
library: `webview2-com` is there already.

**Two things to build in:** at most 60 pictures a second (a 240 Hz display could otherwise ask for
240), and the memory goes only to the app's own windows, read-only, never to a web page.

**What an operator would notice:** a click in the page shows sooner, movement is smoother, and small
text and coloured lines are as sharp as in the page. Nothing in the controls changes.

**Do not build it if** the run on this PC shows no clear processor saving against JPEG at 1080p, or
lost pictures where JPEG loses none. Less memory is part of the goal and is not met on GitHub.

## Run it on this PC
`powershell -ExecutionPolicy Bypass -File tauri/trials/page-path/measure-here.ps1`

About 7 minutes. No window on a display, no focus, no sound, only a temporary folder of its own. It
downloads the program GitHub built, which GitHub keeps until 11 January. It adds the graphics card
numbers. The script has not been run yet; the program it starts has, on GitHub.

Raw results: GitHub runs 52221719744 and 52222971120 of "Page path trial". A first short run,
52220095179, only checked that the ways work, and showed the two window orders of the mirror.
