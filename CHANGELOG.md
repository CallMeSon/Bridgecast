# Changelog

Versions restart at 0.x because the app is in development.

## [0.6.2] - 2027-01-02

This is a security update. Everybody should install it before they import or show the next PowerPoint file.

### Security

- Macros in a PowerPoint file do not run any more when Bridgecast imports or shows it. Everything else in a deck plays as before.
- A deck that needs its macros during the show has to be shown in PowerPoint itself.

## [0.6.1] - 2026-12-18

### Fixed

- A slide image or PDF page that cannot be shown no longer turns Program, HDMI or OMT/NDI black. The last good picture stays on screen and the console shows a warning.
- Turning HDMI on while such a slide is on air no longer leaves the Windows desktop on the second screen.
- After a canvas or fit change, a slow PDF redraw no longer leaves OMT/NDI at the old size.

## [0.6.0] - 2026-12-17

### Added

- Live / Preview switch at the top of the Decks panel. In Preview you can open other decks and move through their slides while the output stays as it is. Put live takes the previewed slide on air, and its label says if that also turns off Black, KV or Freeze. Page Down, Page Up, the background clicker, Black, KV and Freeze keep controlling the show. Known limit: Preview shows still pictures only, so videos, web pages and PowerPoint animations do not play in it.
- 2K QHD (2560×1440) canvas size.

### Changed

- The Up next panel is now called Info. In Preview it shows the running show, with its own Prev and Next.
- Freeze is a smaller, icon-only button. The F key is unchanged.
- Files from your computer are dropped on the Decks panel to add decks, or on Key visual to set the Key visual. The rest of the console no longer accepts file drops.
- Canvas sizes apply at once, with a confirmation message. With an event open, the Canvas button in the header changes that event's size. When nothing is on air, opening an event with a different size switches to that size, and OMT and NDI receivers see the picture restart for about a second.
- New events start at Full HD (1920×1080), even if your default canvas is another size.
- Panels stay usable at any size: the Key visual moves beside a wide deck list, slide thumbnails stop growing and wrap into rows, Info puts its picture on the left when the panel is wide and short, and a short Audio panel scrolls.
- The Slide strip has a taller minimum height, and its bottom row is gone. The deck name and slide count are in the tab row.
- Double-clicking the Program picture no longer resets zoom. Use Reset.

### Fixed

- Zoomed PDF slides, and PowerPoint slides shown as static slides, are redrawn sharp once the zoom settles, on Program and on the HDMI output.
- Zoom no longer jumps back to 1× by itself while you are zoomed in, and taking another slide while dragging no longer carries the old zoom onto it.
- Linux: a PowerPoint file imported with missing fonts no longer looks like a second, failed file. The warning shows once, on the deck, and you can dismiss it.

## [0.5.1] - 2026-12-11

### Fixed

- Narrow Program panel: the sound controls no longer wrap to a second row; they move into the Sound popover.
- Program panel: the blank space under the transport row is gone; the monitor is centred in the spare height.

## [0.5.0] - 2026-12-11

### Added

- Home has a search bar for events and decks, and an event can be deleted from its card menu.
- Header buttons can be hidden from the visibility menu.
- Warnings about native slide shows and capture can be dismissed until Bridgecast is restarted.
- Custom canvas sizes show a status line while you type; Enter applies the size in the header.

### Changed

- New interface: Home, the header, the console panels, dialogs, menus and pop-out windows are redesigned.
- The console layout now uses fixed templates, chosen in the Layout dialog. Panels have minimum sizes, empty areas collapse, and a narrow window moves the right column into the left. The window can be as narrow as 800 px.
- Program zoom controls moved off the picture to the status row below it.
- Turning the clicker on asks for confirmation first.
- PowerPoint decks: deck sound controls are disabled, with a note, because PowerPoint plays their sound itself.

### Fixed

- PowerPoint sound is no longer heard twice.
- Windows, native PowerPoint decks: Fit, Fill and Stretch now apply, so slides are no longer stretched to the canvas.
- Web decks follow a canvas change, and the page window can be larger than the screen.
- Windows, web decks: a large page snapshot no longer fails.
- A frozen web page can no longer be unfrozen before it is ready.
- HDMI output: if the output window crashes, the desktop is not shown while it is rebuilt.
- Clicker keys pressed from the background are ignored when nothing is on air.
- Deleting an event keeps decks that another event uses.

## [0.4.1] - 2026-12-07

### Fixed

- Windows, OMT output: receivers now receive video frames instead of a black picture. Bridgecast now preloads `libvmx.dll` from `resources/omt` before `libomt.dll` so `libomt` does not fail to resolve it on the first send.

## [0.4.0] - 2026-12-05

### Added

- Volume levels in the transport bar and on the Audio Mixer faders can now be adjusted with the mouse wheel or by clicking the percentage and typing a number.
- Subtle motion for lists, thumbnails and banners (honouring Reduce motion in Settings).

### Fixed

- Windows, native PowerPoint decks: the Program picture (HDMI, OMT, NDI and the operator preview) no longer contains the mouse pointer. Bridgecast now captures a hidden mirror of the PowerPoint slide show (a DWM thumbnail) parked outside every display, never the show window itself. When that mirror cannot be created, it falls back to Windows Graphics Capture with the cursor turned off; if both fail, the output shows the slide images and the operator gets a warning. This replaces the known pointer limit noted in 0.3.0. Verified with real PowerPoint on one Windows 11 PC (a sample deck and a deck with video and a 3D model); a monitor hot-plug while live is not verified by hand yet.
- Web decks: the hidden helper window is also re-parked outside all displays when displays are added or change layout.
- Transport bar: muting the live deck no longer changes the width of the transport bar.
- Layout: the on-air event tab leaves room for at least one full tab alongside it, with layout fixes for status tags, transport controls, small windows and dialogs.

### Changed

- Console controls (buttons, switches, sliders, toggles, tabs, inputs, selects, menus, dialogs, popovers, tooltips, badges and alerts) are rebuilt on Base UI and Tailwind 4 with Lucide icons for consistent keyboard navigation, focus rings and tooltips.
- Off air now asks for confirmation in a centred modal alert instead of a popover.
- Deck settings no longer repeats the deck volume control (use the transport bar or the Audio Mixer).
- Transport bar and header: Prev and Next are matching arrow buttons, and the clicker chip uses a presenter remote icon.
- Home and header: when a show is on air, New event steps back to a secondary button so the live controls stay primary, and the header is calmer with the theme toggle left in Settings.
- Light theme: brighter accent colours (orange, violet, blue, rose and amber) with crisp edges on light surfaces.

## [0.3.0] - 2026-12-04

### Added

- Dockable layout: the console is now made of panels (Decks, Slide strip, Up next, Deck settings, Notes, Audio) that you can drag to another place, stack as tabs, resize, close, and open again from the new View button in the header. Program stays locked in place. The default layout looks like the old console.
- Pop-out panels: open a panel in its own window, for example Audio on a second monitor. Space, the arrows, F, B, K, N, D and the clicker keep working there, and it keeps updating while the main window is minimized. Not yet tested by hand with a second monitor.
- Layout presets (Default, Audio, Compact) and your own saved layouts, with rename, delete and Reset layout. The last layout and open pop-outs come back after a restart. Changing the layout never touches what is on air.
- macOS: PowerPoint decks can play Native, like on Windows. With Microsoft PowerPoint installed (macOS 13 or later), an imported PowerPoint file plays as the real PowerPoint slide show in a window that is captured into every output, so animations step per clicker click, transitions play, and video inside slides moves with its sound. Only PowerPoint's sound is taken, never notifications or other apps. The first Native deck asks for Screen & System Audio Recording (System Settings > Privacy & Security); allow Bridgecast, then reopen it. Until then, and whenever PowerPoint fails, the output shows the slide's still image. Edit in PowerPoint is not available on Mac yet. Known limit: PowerPoint also still plays its sound directly on the Mac's default output, so volume, Mute and Black do not silence that copy. Not verified on a real Mac yet.
- Audio Mixer: a new Audio tab in the right panel has one fader per deck, up to 400%, a Master strip (fader, Mute, Monitor) and a dBFS zone meter with a held peak and a CLIP light. CLIP latches when the sound is too loud and clears when you click it or change the deck on air.
- Always-on limiter on every output (HDMI, OMT, NDI and the operator window): the sound never passes -1 dBFS, so boosting a quiet video does not clip.

### Fixed

- Windows: OMT output is available in the installed app. The 0.2.4 installer did not contain the OMT libraries.
- Windows, native PowerPoint decks: when PowerPoint was already open on its start screen, its window now comes back as it was after the show (title bar, taskbar button, size and position). A PowerPoint that Bridgecast did not start is left running.
- Shortcuts such as Space, the arrows, B and K no longer act on the show while a dialog is open. The clicker still steps.
- Windows, native PowerPoint decks: when PowerPoint was already open and maximized, the slide show window could not be sized, so the deck silently played as still images. The show window is now restored before it is sized. It is also found as the window that is new after the show starts, never by title, so the editing window can no longer be taken for the show.
- Windows, native PowerPoint decks: the output showed a scroll bar, a black strip on the right and bottom, an off-centre slide, a 1 px border and dark rounded corners. The scroll bar is switched off in PowerPoint, the Windows 11 border is removed and the corners are made square, and the window is sized twice so PowerPoint re-lays out its slide area. Checked at pixel level on all four edges and corners of every slide of a 3-slide deck.
- Windows, native PowerPoint decks: the mouse pointer no longer gets into the HDMI picture, unless the mouse is moved onto that display. When the Canvas size equals the output display's resolution, PowerPoint's own slide show window is now what the audience sees, on top of the output window, while the deck is live. For Black, KV, Freeze, Zoom, another deck, a PowerPoint failure and HDMI off, the output window goes back on top first. When the sizes differ, the output keeps the captured picture. Known limit: the pointer can still appear in a captured picture, so in the operator preview, OMT and NDI, and on HDMI when the sizes differ. Windows adds it to the capture, and Chromium 156 always asks for it and ignores `cursor: 'never'`. Tested with a simulated output display on a one-display PC only.

### Changed

- The fixed columns and their splitters are replaced by the panels above, so resizing a splitter with the keyboard and the double-click reset are gone.
- macOS: when Microsoft PowerPoint is installed, Bridgecast uses it first to turn an imported PowerPoint file into a PDF, so fonts and layout match what the speaker made. Keynote and then LibreOffice are still used when PowerPoint is missing or fails. The first import asks for permission to control PowerPoint (System Settings > Privacy & Security > Automation), and PowerPoint asks once to grant access to its working folder (Library/Application Support/bridgecast/PowerPoint export): choose Select…, then Grant Access. Without Native playback (older than macOS 13) it stays a Vector deck without animations. Not verified on a real Mac yet.
- Native slide shows (Windows and macOS): quick Next/Prev presses step through the animations one at a time instead of jumping, and PowerPoint is no longer pulled back when a slide has more animations than Bridgecast knows about. Not verified with real PowerPoint on Windows yet.
- Deck volume now goes from 0 to 400% (it was 0 to 200%). Saved decks keep their value. Boost above 100% does not apply to PowerPoint decks while their sound plays outside the app.

## [0.2.4] - 2026-11-29

### Added

- Sound of the deck on air in the transport bar: a mute button and a volume slider next to the Program sound meter always set the deck that is on air, never the selected one. Both are saved to that deck, so the level is already right on its next take. They are off while no deck is on air. With keyboard focus there, arrow keys and Space act on these controls and not on the slides; Escape gives the keys back. After a mouse click the keys stay with the slides.
- Deck volume goes up to 200% for quiet videos (deck menu > Sound…, Deck settings and the transport bar). A mark shows 100%, and above it a hint says the boost can distort loud parts. Master volume stays at 100%. Older builds clip a saved deck level above 100 to 100.
- Monitor device (Settings > Sound and the Sound chip popover): Monitor, the headphones button, can play on its own device while the audience hears the output device. The default is "Same as output device"; if the saved device is not connected, Monitor plays on the output device.
- Linux and macOS: the default audio device is labelled "Default (system)" instead of "Default (Windows)". The private LibreOffice sound sink is no longer listed as a device.

### Fixed

- Deck settings now follows volume and mute changes made in the transport bar. Before, it kept the old level, and using its mute could save that old level over the new one.
- A muted deck's volume slider and number are dimmed, so the level no longer looks like it is being heard. The slider can still be moved.

## [0.2.3] - 2026-11-27

### Fixed

- Linux (GNOME): pressing Super no longer opens Activities over the HDMI output. While HDMI shows, Super, hot corners, show desktop and Super+P are off and the screen does not sleep; your settings come back afterwards.

## [0.2.2] - 2026-11-27

### Added

- Clicker works when Bridgecast is in the background: while another app has focus, PageDown and the Right arrow step Next, PageUp and the Left arrow step Previous, exactly like the same keys in the operator window (web pages get their arrow key, native slides walk their steps). The keys are claimed only while no Bridgecast window is focused, so there is never a double step. Settings > "Clicker works when Bridgecast is in the background" turns it off (on by default, applies at once). If another app already uses one of the keys, Settings names it; on Linux Wayland global keys may be refused.

## [0.2.1] - 2026-11-27

### Added

- Program sound meter: a small bar left of the sound buttons under the Program monitor shows the live level of the Program sound (video, web and PowerPoint). It rests empty when silent and shows "Muted" (hatched, with the word) while the output is muted.
- The operator window plays the Program sound itself when no output window does (HDMI off and no OMT or NDI running), on the Sound device from Settings, with deck and master volume and Mute all. As soon as an output takes over, it stops, so the sound is never doubled.
- Monitor (headphones button next to Mute): the operator window also plays the Program sound while an output does. Off by default and saved in the settings.
- Pan arrows are back next to the zoom controls: a click moves the view one big step, holding an arrow pans smoothly until you let go or reach the edge. Enter and Space work too. No mini-map.

### Fixed

- Video seek slider: the thumb no longer jumps back after you release it, a click lands exactly under the pointer, and a time tooltip shows where you will seek. Arrow keys step 1 s, PageUp/PageDown 10 s, Home/End jump to the ends. Built on Radix Slider.

## [0.2.0] - 2026-11-27

### Changed

- Program monitor: the live slide zooms and pans on the monitor itself. Ctrl+wheel or pinch zooms about the pointer, drag or wheel moves, double-click resets. Zoom out, the zoom level, Zoom in and Reset stay under the monitor; the mini-map and the pan arrows are gone.

### Fixed

- A video deck could show only a still image on the Program monitor and on every output, with no sound, while its media bar kept running. Large clips whose index sits at the end of the file (MP4 without "fast start") failed to load. They now play, with or without HDMI, OMT or NDI connected.
- After "Skip this version", Settings > About > "Check for updates" said "You're up to date." while a newer version existed. A manual check now brings the skipped version back and downloads it again; only the automatic checks keep honoring the skip.

## [0.1.16] - 2026-11-26

### Added

- Media player: a video file (.mp4, .m4v, .mov, .webm, .mkv, .ogv) imports as a Video deck. While it is on air, a media bar under the Program monitor plays, pauses, restarts, seeks and loops it; HDMI, OMT and NDI show only the picture, with no controls. Black and KV hide it and it comes back where the clock is. A file this PC cannot decode is refused at import with a hint to convert it to MP4 (H.264). Windows only in this release; the Linux build follows.

### Changed

- Prepare window (web decks): the preview zooms and pans on the stage itself. Ctrl+wheel or pinch zooms about the pointer (25% to 400%), drag, wheel and the arrow keys pan, and the toolbar has -, the zoom level (Fit, 100%, 200%, 50%), + and Fit, with Ctrl+=, Ctrl+- and Ctrl+0. The mini-map is gone. This zoom is for the preview only and never changes the output.

## [0.1.15] - 2026-11-24

### Fixed

- macOS: the app no longer opens as "damaged". The build is now signed ad-hoc (there is no Apple certificate yet), so the first open shows the usual "cannot verify the developer" prompt instead: right-click the app and choose Open, or on macOS 15 use System Settings > Privacy & Security > Open Anyway.

### Added

- macOS: PowerPoint files (.pptx, .ppt) can be imported. Bridgecast converts them to PDF with Keynote (free from the App Store) or, when Keynote is missing or fails, LibreOffice, then imports the PDF as a Vector deck. There are no animations or native slide show on a Mac, and the converted deck keeps the PowerPoint file as its original. The first import asks for permission to control Keynote (System Settings > Privacy & Security > Automation). Not verified on a real Mac yet.

## [0.1.14] - 2026-11-24

### Changed

- Output and Network settings moved into the header. HDMI, OMT, NDI, Sound and Canvas are now chips at the top of the window; each opens a popover with its settings. Frame rate and "Send content only" are shared by OMT and NDI and shown in both popovers. The Output tab of the right panel is gone (Controls and Info remain).
- An uploaded KV keeps its full width in the library, and its Replace and Remove buttons appear on hover.

## [0.1.13] - 2026-11-20

### Added

- Realtime zoom for the live slide on the HDMI output. Under the Program monitor: zoom in and out (1x to 4x), four arrows to move the zoomed area, a Reset button, and a small map that shows which part is zoomed (click it or drag its rectangle to move the zoom). The audience sees the zoom at once, and the monitor shows the same picture. Zoom goes back to 1x on every take (next slide, jump, other deck) and on Off air. The KV is never zoomed and the controls rest while it is on air. Network outputs (OMT, NDI) do not zoom yet. Picture quality: image slides and PDF pages get softer at high zoom; a live page or PowerPoint show is as sharp as its capture.

## [0.1.12] - 2026-11-19

### Added

- Web decks on Linux run in the built-in Electron page window (the same webview Windows uses when WebView2 is missing): no Chrome/Chromium helper, nothing extra to install, and no screen-cast permission. Google sign-in is not available in that window; on Windows the WebView2 helper still provides it.
- Linux, optional: Settings > "Use Chrome for web pages" (off by default) hosts web decks in the PC's Google Chrome so sites that refuse embedded browsers work. "Sign in to Google" opens Chrome on Bridgecast's own profile with no automation (Google refuses sign-in while DevTools is attached); web pages then reuse that sign-in. Your personal Chrome profile is never used. The choice applies after a restart, Snap Chromium is not supported (the built-in browser is used, with a message), and a helper that keeps failing moves the pages back to the built-in browser.
- The Off air button uses a fixed alert red in both themes, distinct from the user's accent (and so does its confirm).

### Changed

- Linux: animated PowerPoint slides (LibreOffice) now play in a Wayland session too, through Xwayland; logging in with "GNOME on Xorg" is no longer needed. Chromium's window capture asked the PipeWire portal whenever the session said Wayland, and that never listed the slide show window; the app now tells its own capture that the session is X11 (LibreOffice and the other programs it starts still see Wayland). Only a Wayland session without Xwayland keeps still slides. A video inside a slide still plays its sound without its picture in the output.
- The LibreOffice slide show is reported ready about a second later, once its editing view has gone, so the first captured frame is the slide.
- The `.deb` also recommends `gstreamer1.0-plugins-good` and `gstreamer1.0-libav`, which LibreOffice needs to play the H.264/AAC videos PowerPoint saves.

## [0.1.11] - 2026-11-18

### Added

- Web decks on Linux can use the PC's own Chrome or Chromium through a helper (`native/web-bridge-linux`), so pages that reject embedded browsers and "Sign in with Google" work there like on Windows. Without one of those browsers (or with `PPT_WEB_BACKEND=electron`) web decks keep using the built-in Electron window; a helper that stops is replaced and, as a last resort, the pages move back to Electron.
- Images can be added as decks (PNG, JPG, WebP, GIF, BMP, AVIF): one image becomes one deck with one slide, converted to PNG on import. Videos may now be MOV or MKV as well as MP4, M4V and WebM; a codec Chromium cannot play is still refused at import with a message.
- Releasing is two builds on two machines and the release is not complete until both are attached: `node scripts/release.mjs --check X.Y.Z` fails and names what is missing until the Windows installer and the Linux AppImage/.deb are on the same tag.

### Fixed

- A key visual (KV) belongs to one event again: creating or switching to another event no longer shows the previous event's KV, and Remove releases the image (the file is deleted, so it can never be reused). Remove also works while the KV is on air — the output falls back to the live slide, or to black at STANDBY.

## [0.1.10] - 2026-11-17

### Fixed

- The mouse pointer no longer shows up inside the page image on HDMI, OMT or in the preview. Windows' window capture paints the pointer into the frame when it is inside the captured window, and Chromium's `cursor` constraint does not stop it (measured). The helper window is now parked outside every display, where the pointer can never be inside it; the capture still delivers live frames from the parked window (verified with an animated page). The deck snapshot now comes from WebView2's own `CapturePreviewAsync`, so it has no pointer or window frame either.

## [0.1.9] - 2026-11-17

### Changed

- The mouse pointer over a preview hides while it rests and comes back as soon as it moves: on the Prepare page image and on the operator's Program monitor, so the picture stays clean while you watch it.

### Fixed

- The desktop window capture now asks for no mouse pointer in the frame (`cursor: 'never'`), so a pointer cannot be baked into the page image on Chromium builds that add one. Measured on Windows with this Electron: neither the live capture nor the deck thumbnail contains the pointer.

## [0.1.8] - 2026-11-17

### Fixed

- A web deck could stay on "Loading" forever and never show anything: the WebView2 page window was owned by a hidden owner window (WinForms `ShowInTaskbar = false`), and Chromium's window capture does not list owned windows, so no frame ever reached the output. The page window is now a normal top-level window (no owner, no tool-window style) with its taskbar button removed, and capture delivers the page at the Canvas size.
- Web decks now write a diagnostic log to `<userData>/web.log` (`[web]` lines: open, navigation, helper status, capture, HOLD). It also names the reasons that used to be silent: a page that stays loading, a loaded page whose window cannot be captured, and Google's "unusual traffic" verification page (the deck shows an error with that explanation instead of an endless Loading chip).
- The helper's page-hang probe no longer reports a slow navigation as a hung page.

## [0.1.7] - 2026-11-17

### Fixed

- "Sign in with Google" in a web deck: the WebView2 page no longer replaces itself with the sign-in target. While the deck is off air the helper opens a real popup in the same profile, so popup-based sign-in can finish and hand the result back to the page; while the deck is on air the page cannot open a window or navigate itself away.
- If the WebView2 browser process exits, the helper now leaves, so the app restarts it and reopens the pages at their last address instead of leaving dead windows behind (Resume web used to resume a black window).
- A web page stuck in JavaScript raises HOLD after about five seconds instead of leaving the output silently frozen.
- A helper that cannot start at all (missing file or DLL, blocked exe) falls back to the built-in browser for the session and shows one notice, instead of leaving every web deck in Error until a restart.
- Stop in the Prepare toolbar works for web pages; a mouse release and the arrow keys from Prepare are sent to the page correctly.
- The helper end-to-end suite runs on Linux and macOS too (fake helper), and the release script always rebuilds the helper so an old exe cannot be shipped under a new version.

### Known

- The page on air also plays on the PC's default device at the Windows volume; muting it there would silence it for the outputs too (measured), so deck level and Mute apply to the output path only.

## [0.1.6] - 2026-11-17

### Added

- Web decks on Windows run in a real WebView2 (Microsoft Edge) page hosted by a small helper, so sites that reject embedded browsers work, including "Sign in with Google" on Canva. Sign-ins live in a profile folder under the app's data folder and survive a restart.
- A web page can have its own sign-in profile (one deck signed in to one account, another deck to another), and "Sign out of all websites" clears the profiles of the open pages.
- If the helper hangs or is killed, the output holds the last good frame (never black), the helper restarts by itself and reopens every page at the address it was on. After three failed restarts the session switches to the built-in browser instead of leaving the output without a page.
- Web page sound keeps the same deck-volume and master rules, now fed from the helper's audio pipe through the outputs' gain.

### Fixed

- A web page that failed to load loads again after Reload (the error state is cleared when the new document starts), in both the built-in browser and the WebView2 helper.

## [0.1.5] - 2026-11-17

### Added

- Video files (MP4, M4V, WebM) can be added to the library directly, from Add files, drag and drop or the New event dialog: one file becomes one deck with one video slide, named after the file.
- A Bridgecast installed from the `.deb` updates itself: Settings > About > "Check for updates" finds a newer version, downloads it in the background and installs it on "Restart and install" or when Bridgecast is closed. The install asks for the administrator password. A `.deb` of 0.1.4 or older has no updater: install this version by hand once.
- Web decks block ads and trackers (Ghostery filter lists, cached in the data folder, best effort: with no network on the first run the pages load unblocked). It only applies to the web deck profile. `PPT_ADBLOCK=0` turns it off.

### Fixed

- A file added as a video is imported as one slide deck with a poster taken from the video; a file Chromium cannot play is refused with a message and leaves no deck behind.
- The app builds again: the Dark-theme About logo uses its tracked SVG instead of a PNG that was never committed.

## [0.1.4] - 2026-11-17

### Added

- New event sets the event's Canvas (the default, a preset, the HDMI display's size or a custom size) and its Outputs (HDMI, OMT, NDI), so the event is ready when it is used. The outputs are switched when the event takes the output, and a switch changed in the Output panel is remembered by that event.

## [0.1.3] - 2026-11-17

### Added

- A middle click on an event tab closes it. The on-air tab still cannot be closed.

### Changed

- The key visual (KV) box is an upload area: drag and drop an image onto it or click to browse, with a preview, Replace and Remove once an image is set.
- Off air moved from the Controls tab to the top bar, left of the Light / Dark switch. It still asks before it takes the show off air.
- Labels, tabs and buttons can no longer be selected by dragging or double-clicking. Text fields, speaker notes and the OMT source name can still be selected.

### Fixed

- After a click on Cut / Fade (or another switch of that kind) the arrow keys take the next or previous slide again, instead of moving inside the switch.

## [0.1.2] - 2026-11-17

### Added

- New event takes decks at once: drop PPTX, PPT or PDF files or a whole folder into the dialog, or pick them with "Choose files" / "Choose folder". They are imported into the event as soon as it is created.

### Changed

- Bridgecast always starts on Home with no event tab open, and the Home button only opens Home.
- Development runs keep their library in a separate `bridgecast-dev` folder, so test decks no longer appear in an installed Bridgecast on the same PC.

## [0.1.1] - 2026-11-17

### Changed

- Updates no longer wait for a click: a newer version downloads by itself while nothing is on air and installs when Bridgecast is closed. Nothing downloads by itself or installs during a show, "Restart and install" still installs at once, and "Skip this version" also works after the download.
- The update chip in the header reopens the update popover after "Later".

### Fixed

- "Restart and install" is refused while the key visual is on air, not only while a slide is shown.
- Holding Space, or Space with Ctrl/Alt, on a focused update button no longer moves the Program.
- "Check for updates" reports a failed check instead of "You're up to date."
- Release notes from GitHub show as plain text instead of HTML tags.
- A background check no longer hides "Try again" after a failed download.
- `npm run release` works on Windows (npm and npx are run through a shell there).

## [0.1.0] - 2026-11-16

### Added

- Bridgecast keeps every deck of an event in one library and shows the live slide ("Program") fullscreen on a second display over HDMI, with LIVE / FROZEN / BLACK / KV / STANDBY states, Cut and Fade, Freeze, key visuals and a clicker-friendly keyboard map.
- Imports .pptx, .ppt and .pdf decks as native PowerPoint slides, vector PDF pages or still images, with speaker notes and a PNG fallback so the audience never sees the desktop or a black frame.
- Adds sections, video slides, web decks, a per-machine canvas size, OMT and NDI network output, per-deck sound, light and dark themes and a first-run tour.
- Auto-update checks for a newer stable release at startup and every six hours, announces it with a header chip, a popover and a Settings > About block, downloads and installs only when the operator asks, refuses to install while something is on air, and can skip a version.
