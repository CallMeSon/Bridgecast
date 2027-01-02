<!-- acceptance: required -->

# Decks

### F-022 Import and library

- Status: active
- Area: decks / import
- Acceptance:
  - AC-022.1 Given an event with no decks, the Decks panel shows "No decks in this event yet." and its count reads "0 decks". [auto: smoke › "empty library message"]
  - AC-022.2 Given a dropped .pdf file, an import row appears at once and the finished deck has one slide per PDF page (a 3-page PDF gives a 3-slide deck named after the file). [auto: smoke › "dropped PDF imported as a 3-slide deck into the active event"]
  - AC-022.3 Given a dropped .pptx file, it goes through the import queue and appears as a deck when the conversion is done. [none]
  - AC-022.4 Given a PPTX import running, its row shows the percent and "Converting" (or "Queued" at 0 %) with a progress bar labelled "Importing <name>"; the row is not a deck yet (no drag, no remove). [manual: test-checklist › "Impor"]
  - AC-022.5 Given any import in progress or finishing, the output does not change: the tally and the slide on air stay the same. [auto: smoke › "dropping files does not change the output"]
  - AC-022.6 Given an unsupported file (for example .txt), an error row shows its name, the meta "Unsupported" and the message "Only PPTX, PPT, PDF, image (PNG, JPG, WebP, GIF, BMP, AVIF), MP4, M4V, WebM, MOV, or MKV files can be imported."; no deck is created. [auto: smoke › "unsupported file shows an error row"]
  - AC-022.7 Given an error row, clicking it removes the row. [auto: smoke › "clicking the error row removes it"]
  - AC-022.8 Given files from outside are dragged over the console, only the zone under them is highlighted: the deck area of the Decks panel (a drop adds decks) or the Key visual block (a drop sets the Key visual and imports no deck); anywhere else nothing is highlighted and a drop does nothing. There is no whole-window overlay (Home keeps its own). A drag that carries no files (a deck or slide reorder) never shows a zone. [auto: smoke › "a drop on Key visual does not import a deck"]
  - AC-022.9 Given the deck menu of a deck, Remove deck… opens a modal (alert dialog) headed "Remove this deck?" with "<name> · <n> slides. This cannot be undone." and the buttons Cancel and Remove; focus starts on Cancel, Escape cancels, and focus returns to the deck row, or after Remove to the next row. [auto: smoke › "Remove deck asks in a modal "Remove this deck?""]
  - AC-022.10 Given that confirmation, Cancel closes it and keeps the deck and the output unchanged. [auto: smoke › "Cancel keeps the deck and the output"]
  - AC-022.11 Given the live deck, removing it leaves the tally STANDBY and the Program shows the standby card ("Standby") with no image; it never shows another slide. [auto: smoke › "Program shows the standby card, no image"]
  - AC-022.12 Given a removed deck, its folder is deleted from disk. [auto: smoke › "deleted deck folder is removed from disk"]
  - AC-022.13 Given several files at once, imports run one at a time in a FIFO queue (PowerPoint conversion concurrency 1); a failing job reports its error and never stops the jobs after it. [none]
  - AC-022.14 Given a PPT, PPTX or PDF file, every slide is stored as a PNG exactly 1920 px wide (IMPORT_WIDTH, scaled up or down) with its speaker notes kept; an image is scaled down to at most 1920 px wide and never enlarged, and a video file keeps the video's own size and a poster frame instead. [manual: test-checklist › "Impor"]
  - AC-022.15 Given a PowerPoint file, it is kept as original.* and never modified by import, edit or revert. [manual: test-checklist › "Impor"]
  - AC-022.16 Given a PowerPoint import that runs over 5 minutes, it fails with "The import took too long (over 5 minutes). Close any dialog open in PowerPoint, then try again." [none]
  - AC-022.17 Given a dropped folder of page-NN.png files (each page optionally with a page-NN.mp4), it becomes one deck with one slide per page in page-number order. [auto: smoke › "dropped folder imported as a 5-slide video deck ("]
  - AC-022.18 Given a folder with no page-NN.png, the import fails with "This folder has no page-NN.png files. Choose a folder exported from Canva (page-01.png, page-01.mp4, ...)." [none]
  - AC-022.19 Given a PDF that cannot be opened, it is refused with "This PDF is password protected. Remove the protection, then import again." or "The PDF is damaged or cannot be opened. Try exporting it again from the app that made it." [none]
  - AC-022.20 Given a deck imported with a non-fatal warning (for example missing fonts from LibreOffice), a quiet inline notice (warning icon, short text with the missing fonts and full install advice as tooltip/description, and a close X button naming the deck) appears directly under that deck's name and details inside its row or card with no extra row below the list and no pill, badge or popover; it survives view and event switches until closed (closing never takes the deck live and moves focus to the deck row), and it does not return after an app restart even when never closed. [auto: smoke › "import warnings do not return after an app restart, even when never closed"]
  - AC-022.21 (Windows) Given PowerPoint is still closing after the last import, or is busy, when a PowerPoint file is imported, then the import waits 5 seconds and tries once more by itself. If that fails too, the message ends with PowerPoint's own error in brackets. A failure that stays the same (a password, a missing file) is shown at once. [none]
  - AC-022.22 (Windows) Given Remove deck while something still has a file of the deck open, then deleting its files is tried again for a short time; if they stay, the deck is gone from the event and the message says "The deck was removed, but its files could not be deleted. Close any program that has them open." [none]
- Code: src/main/import, src/main/import-queue.ts, src/main/library.ts, src/shared/fonts.ts, src/renderer/src/import, src/renderer/src/components/Library.tsx, src/renderer/src/components/DeckPanel.tsx, src/renderer/src/components/DropOverlay.tsx, src/renderer/src/components/file-drop.ts, src/renderer/src/components/ImportFormat.tsx, src/renderer/src/components/deck-row.ts
- Tests:
  - e2e/tauri-live.mjs › "an older deck list does not hide a newer import"
  - src/main/import-queue.test.ts
  - src/renderer/src/components/file-drop.test.ts
  - src/main/import/pptx.test.ts
  - src/main/import/pdf-source.test.ts
  - src/main/library.test.ts
  - src/shared/fonts.test.ts
  - src/renderer/src/components/deck-row.test.ts
  - e2e/smoke.mjs › "dropped PDF imported as a 3-slide deck into the active event"
  - e2e/smoke.mjs › "dropped PPTX imported through the queue"
  - e2e/smoke.mjs › "dropping files does not change the output"
  - e2e/smoke.mjs › "an import warning creates no extra error row below the deck list"
  - e2e/smoke.mjs › "the deck list row shows the inline warning notice with short text and full tooltip"
  - e2e/smoke.mjs › "the deck grid card keeps the inline warning notice after switching views"
  - e2e/smoke.mjs › "closing the warning removes it without taking the deck live and focuses the deck row"
  - e2e/smoke.mjs › "import warnings do not return after an app restart, even when never closed"
  - e2e/smoke.mjs › "Remove deck asks in a modal "Remove this deck?""
  - e2e/smoke.mjs › "rename from the deck menu saves the new name, slides untouched"
- Manual: docs/test-checklist.md › "Impor"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
- Changed:
  - 2026-12-16 (owner): show the import warning once as a quiet inline notice under the deck row or card (no pill, badge or popover, not saved to deck.json, gone after restart); failed imports keep their own error row (issue #99)
  - 2026-12-17 (owner): no whole-window drop zone in the console; files drop on the Decks panel's deck area or on the Key visual block, and nowhere else
  - 2026-12-23 (owner): Remove deck asks in a modal instead of replacing the deck row

### F-023 Native PowerPoint slide show

- Status: windows-only
- Area: decks / playback
- Acceptance:
  - AC-023.1 Given a PowerPoint deck, its row chip reads "Native · Opening…" until the slide show session is ready, then "Native · Ready"; after a fallback while live it reads "Native · Fallback". [auto: native › "the native deck chip says Native · Ready"]
  - AC-023.2 Given a native deck, taking it puts it live with playback native on the slide the operator chose. [auto: native › "take puts the native deck live"]
  - AC-023.3 Given slide 1 with 3 clicks, each Next runs one animation step: Info reads "Next: step N of 3 on this slide", the step label reads "Slide 1 · step N/3", and the take number does not change within the slide. [auto: native › "Up next says "Next: step"]
  - AC-023.4 Given the last step of a slide is shown, no "Next: step …" text remains. [auto: native › "no step text once the steps are done"]
  - AC-023.5 Given the steps are done, the next Next moves to the next slide and starts a new take. [auto: native › "the 4th Next moves to slide 2 (new take)"]
  - AC-023.6 Given native decks, at most two slide show sessions are open at once (the live deck and the next native deck) and the next one is opened ahead, so a deck switch does not show a loading gap. [none]
  - AC-023.7 Given a fast Next/Prev burst, the engine is walked one move at a time (up to 8 moves) instead of jumping, so animations are not rebuilt; a farther jump uses goto. [none]
  - AC-023.8 (Windows) Given a native slide is on air, its sound (48 kHz stereo PCM over the named pipe, in 10 ms blocks) is forwarded to every output window and the output gain applies; Black and KV stop it, Freeze does not. [none]
  - AC-023.9 Given the engine reports a position after the operator moved, the app takes the engine's position: it wins over the reducer's own count once the engine settles. [none]
  - AC-023.10 Given the slide show window cannot be listed for capture, the output shows the slide's PNG and never a screen or another window. [none]
  - AC-023.11 (Windows) Given Bridgecast closes or the helper hangs, no POWERPNT.EXE is killed: the helper ends and any PowerPoint the operator opened stays. [manual: test-checklist › "Putar PPT asli (native slideshow)"]
  - AC-023.12 (Windows) Given a native slide at step 0 that has an animation that starts by itself, one Back shows the previous shown slide and stays there, with every click built when the show has been through it. [manual: test-checklist › "Putar PPT asli (native slideshow)"]
  - AC-023.13 (Windows) Given the slide show changes several times quickly and then stops, then every output ends on the last picture and keeps it; in the Rust app the output window has it within 200 ms of the last change. [manual: test-checklist › "Putar PPT asli (native slideshow)"]
  - AC-023.14 Given a native deck taken before its slide show is ready, at any slide, then it plays as images and the slide show takes over at the start of that slide, so that the next Next plays its first animation. After a Next, a Back or a jump made meanwhile, after a crash or hang, and after Resume PowerPoint the slide stays fully built. [manual: test-checklist › "Putar PPT asli (native slideshow)"]
  - AC-023.15 (Windows) Given a PowerPoint file with macros, when it is imported or its slide show runs, then its macros do not run; in Edit in PowerPoint the settings of PowerPoint's Trust Center decide. If PowerPoint does not take the setting, the file is not opened and the operator is told to close PowerPoint and try again. [none]
- Code: src/main/slideshow, native/ppt-bridge, src/renderer/src/slideshow.ts, src/renderer/src/slideshow-sound.ts, src/renderer/src/components/StreamLayer.tsx, src/renderer/src/components/NativeNotices.tsx
- Tests:
  - src/main/slideshow/manager.test.ts
  - src/main/slideshow/walk.test.ts
  - src/main/slideshow/powerpoint-engine.test.ts
  - tauri/src-tauri/src/slideshow/frames.rs
  - e2e/tauri-stream.mjs › "a slide show that can be captured again is live by itself"
  - e2e/native.mjs › "the native deck chip says Native · Ready"
  - e2e/native.mjs › "take puts the native deck live"
  - e2e/native.mjs › "the 4th Next moves to slide 2 (new take)"
- Manual: docs/test-checklist.md › "Putar PPT asli (native slideshow)"
- Spec: docs/superpowers/specs/2026-10-27-native-slideshow-design.md
- Changed:
  - 2026-10-31 implemented, verified on Linux with a fake engine only
  - 2026-12-05 cursor-free capture through a mirror window (plan 2026-12-05-ppt-mirror-capture.md)
  - 2026-12-11 Bridgecast's own copy of the slide show sound and its controls limited (F-018, F-019)
  - 2027-01-01: a deck taken before PowerPoint was ready goes back to the start of its slide once PowerPoint is ready; until now the slide stayed fully built and its animations were lost (owner yes, #153).
  - 2027-01-02: macros in a deck do not run in a show (approved by the owner).

### F-024 PowerPoint fallback (never black, never desktop)

- Status: windows-only
- Area: decks / playback
- Acceptance:
  - AC-024.1 Given a native deck is live and the engine crashes, a warning appears: "PowerPoint is not responding. Showing still slides. Save your other PowerPoint files, then press Resume PowerPoint." [auto: native › "the fallback warning appears after the engine crashed"]
  - AC-024.2 Given that crash, the deck falls back to still slides on the same slide (the slide index does not change). [auto: native › "fallen back: still slides, same slide"]
  - AC-024.3 Given the fallback, the output layer is the slide's PNG, not a stream capture. [auto: native › "the layer is the PNG, not a stream ("]
  - AC-024.4 Given the fallback, every captured frame still shows the same slide's PNG (never black, never the desktop). [auto: native › "after the crash the output shows the same slide's PNG ("]
  - AC-024.5 Given the engine restarts in the background and the slide show is open again, the deck returns to native by itself on the same slide and the warning disappears. [auto: native › "the slide show returns to native on the same slide"]
  - AC-024.6 Given a hung engine, it is pinged every 1000 ms; 3000 ms without an answer counts as a hang, so the app falls back and restarts it, retrying the open every 3000 ms. [none]
  - AC-024.7 Given the Resume button, labelled "Resume <program>" (Resume PowerPoint on Windows, Resume LibreOffice on Linux), it is enabled only once the deck's slide show session is open again; until then it stays focusable with aria-disabled and the hint "Resume <program> is available when the slide show is ready." [none]
  - AC-024.8 Given the pointer-free mirror capture failed, the warning "PowerPoint can't be captured without the pointer on this PC. The output shows the slide images." appears and the output shows the PNG. [none]
  - AC-024.9 Given the slide show window cannot be captured, the output shows the slide's PNG with "The slide show window cannot be captured. The output shows still slides." [none]
  - AC-024.10 Given the slide show window is captured black although the slide is not (Windows has not painted it yet), the slide's PNG stays on the output until the capture shows something. A black picture goes on air only on a black slide, or while clicks still have to bring the slide's content. [none]
- Code: src/main/slideshow/manager.ts, src/main/slideshow/engine.ts, src/main/slideshow/fake-engine.ts, src/renderer/src/components/NativeNotices.tsx
- Tests:
  - src/main/slideshow/manager.test.ts
  - e2e/native.mjs › "the fallback warning appears after the engine crashed"
  - e2e/native.mjs › "after the crash the output shows the same slide's PNG"
  - tauri/src-tauri/src/slideshow/frames.rs
  - e2e/tauri-stream.mjs › "a slide show whose capture ended shows its slide"
  - e2e/tauri-stream.mjs › "a black first picture does not replace the slide"
  - src/renderer/src/black-picture.test.ts
  - e2e/native.mjs › "the slide show returns to native on the same slide"
- Manual: docs/test-checklist.md › "Putar PPT asli (native slideshow)"
- Spec: docs/superpowers/specs/2026-10-27-native-slideshow-design.md

### F-025 Edit in PowerPoint and Revert

- Status: windows-only
- Area: decks / deck menu
- Acceptance:
  - AC-025.1 Given a PowerPoint deck, Edit in PowerPoint makes the working copy edit.pptx from source.* and opens it in a normal PowerPoint window. [auto: native › "Edit in PowerPoint prepared the working copy edit.pptx"]
  - AC-025.2 Given a saved edit while the deck is live, the banner reads "Changes apply when this deck leaves air." and the live deck keeps its old source file. [auto: native › "a save while live shows "Changes apply when this deck leaves air.""]
  - AC-025.3 Given that pending edit and the deck leaves air, the saved version is applied to the deck's files and the banner goes away. [auto: native › "the pending edit is applied after the deck left air"]
  - AC-025.4 Given the pending banner, Apply now asks "Apply the changes now, while this deck is on air?" inline; only Apply now applies it, Cancel or Escape keeps waiting. [none]
  - AC-025.5 Given Revert, the confirmation reads "Undo all edits and go back to the imported file?"; reverting re-exports original.* and drops the working copy, so a later save of it cannot undo the revert. [auto: native › "Revert puts the imported file back as the deck source"]
  - AC-025.6 Given original.*, edits and Revert never modify it. [auto: native › "original.pptx is never modified"]
  - AC-025.7 Given a save, the export starts 1000 ms after the last file change; a failed export shows "Your changes could not be loaded. The previous version is still used. Save the file again in PowerPoint." and the old files stay. [none]
  - AC-025.8 (Linux) Given Edit in LibreOffice, the warning "LibreOffice may change animations or layout when it saves a PowerPoint file. The client's original file is not changed." comes first and only the Edit in LibreOffice button continues. [none]
- Code: src/main/slideshow/editor.ts, src/main/import/pptx.ts, scripts/export-pptx.ps1, tauri/src-tauri/src/slideshow/editor.rs, tauri/src-tauri/src/slideshow/editor_real.rs
- Tests:
  - src/main/slideshow/editor.test.ts
  - tauri/src-tauri/src/slideshow/editor/tests.rs
  - e2e/native.mjs › "a save while live shows "Changes apply when this deck leaves air.""
  - e2e/native.mjs › "original.pptx is never modified"
  - e2e/native.mjs › "Revert puts the imported file back as the deck source"
- Manual: docs/test-checklist.md › "Putar PPT asli (native slideshow)"
- Spec: docs/superpowers/specs/2026-10-27-native-slideshow-design.md

### F-026 Vector and still playback

- Status: active
- Area: decks / playback
- Acceptance:
  - AC-026.1 Given a PDF deck set to Vector, taking it renders the page as a <canvas> layer (pdf.js) on the output. [auto: native › "a vector deck renders a <canvas> layer on the output"]
  - AC-026.2 Given a deck with no saved playback value, it plays as Still images (its PNGs). [none]
  - AC-026.3 The deck row chip reads "Vector", "Still images", or for a native deck "Native · Opening…", "Native · Ready" or "Native · Fallback". [none]
  - AC-026.4 Given a vector page that cannot be drawn (a broken source.pdf), the layer shows that slide's PNG poster instead, never black; the other pages stay vector. [auto: native › "a broken source.pdf shows the slide PNG (not black)"]
  - AC-026.5 Given a vector page is taken, the slide's PNG is on screen at once and the drawn page replaces it in the same place and size (Fit, Fill, Stretch). Drawing starts 120 ms after the take, 400 ms in the Rust app (VECTOR_DELAY_MS), so a page passed by quickly is never drawn, and has no time limit. A zoom redraw has no time limit either: the soft picture stays until the sharp one arrives or the zoom changes. [none]
  - AC-026.6 Given a drawn vector page, the next page is rendered ahead into the document cache (given up when another page is asked for), and a resize redraws after 150 ms (the drawn page is CSS-scaled meanwhile). [none]
  - AC-026.7 Given a PDF or any other non-PowerPoint deck, Native is never offered: only pptx decks can play native, and PDF is never Native. [none]
  - AC-026.8 Given a vector PDF page that cannot be drawn, the previous picture stays until the fallback PNG has decoded; if that PNG also fails, the previous picture stays and the operator is alerted. [auto: native › "broken PDF page with broken poster keeps the previous picture (no black frame)"]
  - AC-026.9 Given any still deck, each window showing Program keeps decoded ahead the slide on air, three in the direction of travel, one behind and the first slide of the next and previous deck (at most 32 megapixels, about 128 MB per window). [none]
  - AC-026.10 Given a slide the window already holds decoded, in the Rust app Next puts it on screen without waiting for the pictures still being decoded. [auto: slide-latency › "a slide decoded ahead goes up without waiting for the decode queue"]
  - AC-026.11 Given Next in the Rust app to a slide not decoded yet (quick clicking, or a browser that drops decoded pictures), its small picture (320 px) goes up at once and the sharp one replaces it when it has decoded; slides passed by are not read. If the sharp picture cannot be loaded the small one stays and the operator is alerted. [auto: slide-latency › "quick Next to a slide not decoded yet shows it, small first"]
- Code: src/renderer/src/components/PdfLayer.tsx, src/renderer/src/components/StillPicture.tsx, src/renderer/src/pdf-render.ts, src/renderer/src/components/pdf-doc.ts, src/renderer/src/components/pdf-page.ts, src/renderer/src/warm.ts, src/shared/playback.ts
- Tests:
  - src/renderer/src/warm.test.ts
  - src/shared/playback.test.ts
  - src/renderer/src/pdf-render.test.ts
  - src/renderer/src/components/pdf-page.test.ts
  - src/renderer/src/components/pdf-doc.test.ts
  - src/renderer/src/components/pdf-read.test.ts
  - tauri/src-tauri/src/protocol.rs
  - e2e/native.mjs › "a vector deck renders a <canvas> layer on the output"
  - e2e/native.mjs › "a broken source.pdf shows the slide PNG (not black)"
  - e2e/native.mjs › "broken PDF page with broken poster keeps the previous picture (no black frame)"
  - e2e/slide-latency.mjs › "a slide decoded ahead goes up without waiting for the decode queue"
  - e2e/slide-latency.mjs › "quick Next to a slide not decoded yet shows it, small first"
  - e2e/slide-latency.mjs › "and the slides passed by are never read"
- Manual: docs/test-checklist.md › "Impor"
- Spec: docs/superpowers/specs/2026-10-27-native-slideshow-design.md
- Changed:
  - 2026-12-23: a slow page no longer stays on its poster, and a slow zoom redraw is no longer dropped (owner feedback: soft PDF when zoomed).
  - 2026-12-23: a take shows the slide's PNG at once and the vector page replaces it; neighbour slides are decoded ahead (owner: the picture came late after Next).
  - 2026-12-27: in the Rust app a slide decoded ahead no longer queues behind its neighbours; quick Next shows a slide not decoded yet small first and skips the ones passed by.

### F-027 PowerPoint on macOS

- Status: active
- Area: decks / macOS
- Acceptance:
  - AC-027.1 (macOS) Given a .pptx or .ppt import, it is converted to PDF in main by Microsoft PowerPoint if installed, else Keynote, else LibreOffice, then imported as a PDF deck. [manual: test-checklist › "PowerPoint on macOS (PowerPoint / Keynote / LibreOffice)"]
  - AC-027.2 (macOS) Given none of the three apps is installed, the import is refused with "Install Microsoft PowerPoint, Keynote (free from the App Store) or LibreOffice to import PowerPoint files, or export the file to PDF and import the PDF." [none]
  - AC-027.3 (macOS) Given Automation was refused, the message names the app and the fix: "Bridgecast is not allowed to control Microsoft PowerPoint. Allow it in System Settings > Privacy & Security > Automation, then import again." (Keynote: "Bridgecast is not allowed to control Keynote. …"). [none]
  - AC-027.4 (macOS) Given the conversion fails for another reason, "The PowerPoint file could not be converted to PDF. Export it to PDF from PowerPoint or Keynote and import the PDF." shows; one conversion is killed after 180 s. [none]
  - AC-027.5 (macOS) Given macOS 13+ and PowerPoint for Mac, the deck is kept as a PowerPoint deck and plays Native through mac-ppt-bridge: AppleScript drives a windowed slide show, the window is captured and cropped below its title bar, and sound comes through ScreenCaptureKit and a Unix socket. [manual: test-checklist › "Putar PPT asli di Mac (PowerPoint for Mac, helper `mac-ppt-bridge`)"]
  - AC-027.6 (macOS) Given PowerPoint is missing or macOS is older than 13, the deck plays Vector only. [none]
  - AC-027.7 (macOS) Given Screen & System Audio Recording is refused, stills show with the warning "Allow Bridgecast in System Settings > Privacy & Security > Screen & System Audio Recording, then reopen Bridgecast. Showing still slides." [manual: test-checklist › "Putar PPT asli di Mac (PowerPoint for Mac, helper `mac-ppt-bridge`)"]
- Code: src/main/import/mac-convert.ts, src/main/slideshow/powerpoint-engine.ts, native/mac-ppt-bridge, src/main/platform.ts
- Tests:
  - src/main/import/mac-convert.test.ts
  - src/main/slideshow/powerpoint-engine-mac.test.ts
  - src/main/platform-mac.test.ts
- Manual: docs/test-checklist.md › "PowerPoint on macOS (PowerPoint / Keynote / LibreOffice)"
- Spec: docs/superpowers/specs/2026-11-26-mac-native-slideshow-design.md
- Changed:
  - 2026-11-26 PowerPoint export and Native playback on macOS added

### F-028 PowerPoint decks on Linux (LibreOffice)

- Status: active
- Area: decks / Linux
- Acceptance:
  - AC-028.1 (Linux) Given soffice and python3-uno are installed, PowerPoint decks play Native through LibreOffice Impress (native/lo-bridge) with Edit in LibreOffice. [manual: test-checklist › "Putar PPT di Linux (LibreOffice)"]
  - AC-028.2 (Linux) Given soffice or python3-uno is missing, PowerPoint import is refused with "Install LibreOffice Impress and python3-uno to import PowerPoint files, or export the file to PDF and import the PDF." [none]
  - AC-028.3 (Linux) Given Wayland without Xwayland (no X11 capture), the message reads "Animated slides need X11 on Linux, through Xwayland or an X11 session ('GNOME on Xorg'). Showing still slides." and decks play Vector or Still images. [none]
  - AC-028.4 (Linux) Given a Wayland session where the app runs on Xwayland, the slide show plays natively and no GNOME "Share screen" dialog appears. [manual: test-checklist › "Putar PPT di Linux (LibreOffice)"]
  - AC-028.5 (Linux) Given the sound sink is available, LibreOffice's sound goes into the private null sink pptshare_lo and is captured from the remap source pptshare_lo_input, so nothing reaches the speakers directly; otherwise it plays on the default device with the note "LibreOffice sound plays on this PC's default device only." Only the modules loaded by this run are unloaded (by id); a leftover sink is reused and never unloaded. [none]
  - AC-028.6 (Linux) Given a video inside a slide, its sound plays but its picture is not captured (known gap). [none]
  - AC-028.7 (Linux) Given a saved edit while the deck is live, it waits ("Changes apply when this deck leaves air.") until the deck leaves air or Apply now, exactly like Edit in PowerPoint. [manual: test-checklist › "Putar PPT di Linux (LibreOffice)"]
- Code: src/main/slideshow/libreoffice-engine.ts, src/main/slideshow/pulse-sink.ts, src/main/import/libreoffice.ts, native/lo-bridge, src/renderer/src/lo-sound.ts
- Tests:
  - src/main/slideshow/libreoffice-engine.test.ts
  - src/main/slideshow/pulse-sink.test.ts
  - src/main/import/libreoffice.test.ts
- Manual: docs/test-checklist.md › "Putar PPT di Linux (LibreOffice)"
- Spec: docs/superpowers/specs/2026-10-27-libreoffice-linux-design.md

### F-029 Video slides and video files

- Status: active
- Area: decks / video
- Acceptance:
  - AC-029.1 Given a video slide is taken, it plays once from its first frame with no black frame on the Cut, then holds its last frame. [auto: smoke › "video starts from its first frame, no black frame on the Cut (end point "]
  - AC-029.2 Given the video played to its end, the output keeps the last frame: a later capture is the same frame. [auto: smoke › "video slide: first frame differs from the last, then it holds ("]
  - AC-029.3 Given a video slide, its strip thumbnail and its Info entry carry a play mark; image slides do not. [auto: smoke › "strip thumbnails 1, 3 and 4 carry data-video and the play mark, 2 and 5 do not ("]
  - AC-029.4 Given one MP4, M4V, WebM, MOV or MKV file added, it becomes one deck with one video slide named after the file, the video's own size, and a poster from a frame near the start. [auto: smoke › "the deck keeps the video size and one slide ("]
  - AC-029.5 Given two video files imported together, two decks appear, named after the files (extension removed). [auto: smoke › "two deck files become two decks (got "]
  - AC-029.6 Given a video Chromium cannot decode or an empty file, it is refused at import with a message and no deck or slide is stored. [auto: smoke › "no deck was left behind for a refused video file"]
  - AC-029.7 Given the direct path (Add files, drag and drop), a bad video says "This video cannot play here. Convert it to MP4 (H.264), then import it again."; the main import queue says "This video cannot be played by Bridgecast. Export it as H.264 MP4 or WebM, then add it again." and an empty file says "This video file is empty. Choose another file." [none]
  - AC-029.8 Given a media deck is on air, the operator shows the MediaBar (play/pause, restart, time, seek, loop) and the output <video> has no controls; another video deck keeps it, a non-media deck or Off air removes it. [auto-blocked: #14]
  - AC-029.9 Given the MediaBar, Play resumes every output, a seek moves them to the same position, ArrowRight on the seek slider moves 1 s, and Loop keeps the video looping. [auto-blocked: #14]
  - AC-029.10 Given a video slide on air, changing the deck or master volume changes the output gain (deck 50 × master 50 gives 0.25) without replaying the video: the same <video> and take stay. [auto: smoke › "deck 50 x master 50: output gain 0.25"]
  - AC-029.11 Given a taken video that has no frame after 150 ms, its still (the poster) is on screen until the video plays over it; after 3000 ms without a frame the video is given up, the poster stays and nothing plays. [auto: smoke › "a video stuck pending for 3 s shows its poster, nothing plays ("]
  - AC-029.12 Given rapid Next over a video slide, it is never shown (the superseded video is paused and removed). [auto: smoke › "rapid Next over a video slide never shows it ("]
  - AC-029.13 Given a Fade from one video slide to another, no black frame appears. [auto: smoke › "fade video to video never shows black ("]
  - AC-029.14 Given a video slide whose MP4 is missing, its poster shows. [auto: smoke › "missing MP4 shows the poster ("]
  - AC-029.15 Given a folder of page-NN.png + page-NN.mp4, a video page plays once when its slide goes live and carries the play mark. [manual: test-checklist › "Slide video"]
- Code: src/main/import/folder.ts, src/main/import/video-file.ts, src/main/import/grab-poster.ts, src/shared/video-file.ts, src/shared/media.ts, src/renderer/src/media-sync.ts, src/renderer/src/media-probe.ts, src/renderer/src/components/MediaBar.tsx
- Tests:
  - src/main/import/folder.test.ts
  - src/main/import/video-file.test.ts
  - src/shared/media.test.ts
  - src/renderer/src/media-sync.test.ts
  - e2e/smoke.mjs › "video slide: first frame differs from the last, then it holds"
  - e2e/smoke.mjs › "dropped folder imported as a 5-slide video deck"
  - e2e/smoke.mjs › "a video stuck pending for 3 s shows its poster, nothing plays"
- Manual: docs/test-checklist.md › "Slide video"
- Spec: docs/superpowers/specs/2026-10-09-video-slides-design.md
- Changed:
  - 2026-11-17 direct video file import (spec 2026-11-17-video-file-import-design.md)
  - 2026-12-23 a slow video shows its still at once instead of keeping the previous slide (AC-029.11; owner: every take shows the right slide at once).

### F-030 Image slides

- Status: active
- Area: decks / import
- Acceptance:
  - AC-030.1 Given a PNG, JPG, WebP, GIF, BMP or AVIF file, it becomes one deck with one slide, decoded and re-encoded as PNG. [manual: test-checklist › "Impor"]
  - AC-030.2 Given an image wider than 1920 px, it is scaled down to 1920 px wide keeping its aspect; an image narrower than 1920 is never enlarged. [none]
  - AC-030.3 Given an animated image, only its first frame is kept. [none]
  - AC-030.4 Given an image that cannot be decoded, it is refused with "This image cannot be opened. Try a PNG, JPG, WebP, GIF, BMP, or AVIF file." [none]
  - AC-030.5 Given a zero or non-finite image size, it is refused with "This image has no usable size. Try another file." [none]
  - AC-030.6 Given an imported image deck, taking it shows its image slide live on the output. [auto: smoke › "an image slide is live for the Fit checks"]
- Code: src/shared/image-file.ts, src/renderer/src/import/image.ts, src/main/import/index.ts
- Tests:
  - src/renderer/src/import/image.test.ts
  - src/main/import/index.test.ts
- Manual: docs/test-checklist.md › "Impor"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md

### F-038 Deck menu, rename and order

- Status: active
- Area: operator / Decks panel
- Acceptance:
  - AC-038.1 Given a deck row, its menu (right-click, Shift+F10 or the three-dots button) is labelled "Deck menu" and lists, in order: for a web deck Prepare…, Edit URL and Reload; Rename…, Sound…, Add section above; one "Move" row with the buttons Move up and Move down; for a PowerPoint deck Edit in PowerPoint and Revert to imported file (disabled until the deck is edited); for every deck but a web deck one "Display mode" row (Fit, Fill, Stretch); then how it plays: a "Still images" switch when the deck can be Vector or Still images, one "Playback" row (Native, Vector, Still) when it has three modes, nothing when Still images is all it can do; and Remove deck… last. [auto: smoke › "deck menu has an accessible name"]
  - AC-038.2 Given the first deck, Move up is disabled in its menu (still focusable so its state is readable). [auto: smoke › "Move up is disabled on the first deck"]
  - AC-038.3 Given a menu Move down, the deck moves one place and focus stays on the moved deck. [auto: smoke › "menu move keeps focus on the moved deck"]
  - AC-038.4 Given focus on a deck, Alt+ArrowDown moves it one place down, keeps focus, and never acts as Next or Prev. [auto: smoke › "Alt+ArrowDown reorders the focused deck"]
  - AC-038.5 Given Alt+Arrow is held (key repeat), the deck moves only once per press. [none]
  - AC-038.6 Given a reorder, the order is saved at once and "Order saved" shows. [auto: smoke › "a saved reorder shows the "Order saved" confirmation"]
  - AC-038.7 Given the "Order saved" note, it clears by itself after 3 s. [auto: smoke › "the confirmation clears by itself"]
  - AC-038.8 Given a deck moved, the rows animate to their new places. [auto: smoke › "deck rows animate when a deck moves"]
  - AC-038.9 Given Reduce motion is on, the rows do not animate when a deck moves. [auto: smoke › "reduced motion: deck rows do not animate"]
  - AC-038.10 Given F2 on a focused deck, the row becomes a rename input with the name selected; Escape cancels and keeps the old name. [auto: smoke › "F2 opens rename, Escape cancels it"]
  - AC-038.11 Given the rename input, Enter or leaving the field saves; an empty name is refused with "Deck name is empty. Type a name, for example "Session 1: Opening"." and stays open after Enter (on blur the row closes and the old name stays). [auto: smoke › "an empty name is refused with a message"]
  - AC-038.12 Given a name over 120 characters, it is refused with "Deck name is too long. Use 120 characters or fewer."; control characters are refused with "Deck name contains unsupported characters. Retype the name." [none]
  - AC-038.13 Given the deck menu, Rename… opens the same rename row, and a saved rename changes only the name (slides untouched). [auto: smoke › "rename from the deck menu saves the new name, slides untouched"]
  - AC-038.14 Given a drag reorder of decks, the output and the slide position do not change. [auto: smoke › "reordering decks does not change the output or position"]
  - AC-038.15 Given the deck menu, ↑ and ↓ step through its rows and ← and → through the choices inside a row; moving chooses nothing and leaves the output as it is; Enter or Space chooses, closes the menu and returns focus to the deck. [auto: native › "left and right alone change nothing, also on the output"]
  - AC-038.16 Given the last deck, Move down is disabled in its menu (still focusable so its state is readable). [auto: native › "Move down is disabled on the last deck"]
  - AC-038.17 Given a PDF deck, the menu's "Still images" switch turns Still images on and off (off is Vector). [auto: native › "the Still images switch works both ways"]
- Code: src/renderer/src/components/DeckPanel.tsx, src/renderer/src/components/deck-row.ts, src/renderer/src/components/StatusTag.tsx
- Tests:
  - e2e/native.mjs › "a key pressed as the menu opens is not undone"
  - e2e/native.mjs › "the first item has the focus before the next frame"
  - src/renderer/src/components/deck-row.test.ts
  - e2e/smoke.mjs › "Alt+ArrowDown reorders the focused deck"
  - e2e/smoke.mjs › "F2 opens rename, Escape cancels it"
  - e2e/smoke.mjs › "an empty name is refused with a message"
- Manual: docs/test-checklist.md › "Library dan event"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
- Changed:
  - 2026-12-24 (owner): the deck menu is shorter: Sound… moves up, Move up and Move down share one row, Display mode and Playback are one row each (a switch for Vector or Still images), and their group headings are gone

### F-051 Bridgecast player: the choice and what looks different

- Status: windows-only
- Area: decks / playback
- Acceptance:
  - AC-051.1 (Windows) Given the Rust app, Settings has "PowerPoint files" under Sound with "PowerPoint" (the default) and "Bridgecast player (beta)", and a line that explains the chosen one; the Electron app has no such part. [none]
  - AC-051.2 (Windows) Given the choice differs from what runs, "Restart Bridgecast to use this." shows below it and goes when the choice is set back; the choice counts from the next start. [none]
  - AC-051.3 (Windows) Given the save fails, the choice goes back and the error message shows. [none]
  - AC-051.4 (Windows) Given the player runs, Deck settings of a PowerPoint deck lists "Different from PowerPoint" by slide ("All slides" for the whole deck); an empty report reads "Nothing found that looks different." and a deck never checked reads "Checked when the deck is opened for the show." [none]
  - AC-051.5 (Windows) Given the player runs, Bridgecast plays the sound of a native deck: Monitor works, the PC's default device gets the sound, and no text speaks of PowerPoint's own volume. [none]
  - AC-051.6 (Windows) Given the player runs, the deck menu has no "Edit in ..." (the player cannot edit), and the playback hint and fallback texts name the Bridgecast player. [none]
  - AC-051.7 (Windows) Given a choice that differs from what runs is saved, a pop-up asks to restart, over Settings: "Later" (focused) and "Restart now". "Later" or Escape closes it, keeps the choice and leaves Settings open. A choice that is what runs asks nothing. [none]
  - AC-051.8 (Windows) Given the pop-up and a show on air, its text names the event and says that restarting stops the output, and "Restart now" is the destructive button; it follows the show going on or off air at once. [none]
  - AC-051.9 (Windows) Given "Restart now", also on air, Bridgecast quits the ordinary way, without the close-on-air question, and opens once with the new choice, not on air. A restart that fails says "Could not restart. Close Bridgecast, then open it again." [none]
  - AC-051.10 (Windows) Given the player runs and its pictures take long, the sound of a slide goes on without gaps, and Next, Back, a jump, mute and volume act on it at once. [none]
- Code: src/renderer/src/components/PptPlayerChoice.tsx, src/renderer/src/ppt-restart.ts, src/renderer/src/components/AskDialog.tsx, src/renderer/src/components/DeckSettings.tsx, src/shared/settings.ts, tauri/src-tauri/src/settings.rs, tauri/src-tauri/src/slideshow/output.rs
- Tests:
  - e2e/settings.mjs › "another choice asks for a restart"
  - e2e/settings.mjs › "after a new start the player runs"
  - e2e/settings.mjs › "a new choice opens the question, and Later has the focus"
  - e2e/settings.mjs › "on air the question warns and Restart now works"
  - e2e/settings.mjs › "after Restart now the player runs"
  - e2e/settings.mjs › "only one Bridgecast is left, and it stays one"
  - src/renderer/src/ppt-restart.test.ts
  - e2e/settings.mjs › "the saved report lists every line"
  - e2e/smoke.mjs › "Electron Settings have no PowerPoint files part"
  - src/main/settings.test.ts
  - src/shared/audio-levels.test.ts
  - src/renderer/src/model.test.ts
  - native/ppt-player/tests/host.rs
- Manual: docs/test-checklist.md › "Bridgecast player (Windows, aplikasi Rust)"
- Changed:
  - 2026-12-31 (owner): a saved choice that differs from what runs opens a pop-up with "Restart now" or "Later"; restarting is allowed on air, with a warning
