Bridgecast Tauri 0.2.0 is the first release of the new Bridgecast for Windows. It installs beside Bridgecast 0.6.1, keeps its own data and does not replace it. Do not run both at a show: each one would use the second display.

## New since 0.6.1

### PowerPoint

- Beta: play .pptx files without the PowerPoint program. Choose "Bridgecast player (beta)" in Settings > PowerPoint files, then restart. Some effects can look different; Deck settings lists what Bridgecast found. To edit a deck you still need PowerPoint.
- The deck volume, the master volume and Mute now also control the sound of PowerPoint.
- A deck that you take before PowerPoint is ready starts at the beginning of its slide, so no animation is lost.
- When PowerPoint is busy during an import, Bridgecast tries once more by itself.

### Web pages

- Website accounts: log in once in Settings > Website accounts, and your web pages open logged in. You can keep up to 10 accounts. This part works and will still be updated.
- Volume and Mute now also work on the sound that a web page plays on this PC.
- You can change the address of a page on air in Prepare. The output keeps its last picture until you press Resume web.
- While you type in a pop-up of a web page, the clicker does not move the show.

### The console

- Settings is now a page with a menu and a search. The clicker still moves the show while it is open.
- Event tabs have a new look, with one clear mark on the event that is on air.
- When you drag a panel, the layout shows every place where you can drop it.
- New event is wider and shows a preview of your files.
- Bridgecast asks before you close it while something is on air.
- The displays stay on while an output is on.

## Install

Windows can show a warning about an unknown publisher, because the installer has no Windows certificate. Click More info, then Run anyway.

From this version on, Bridgecast finds its own updates. It never installs one while something is on air.

## Bring your events from 0.6.1

This copies your events, decks, key visuals, settings and layouts. It works only while the new app has no events. It only reads the data of 0.6.1 and does not change it. Website logins are not copied.

1. Close Bridgecast 0.6.1 and the new app.
2. Press the Windows key and R, paste this line and press Enter:

`"%LOCALAPPDATA%\Bridgecast Tauri\bridgecast-tauri.exe" --copy-from-electron`

3. Wait for the message that says how many files were copied. Keep both apps closed until then. Then start the new app.
4. If you use a fixed sound device, choose it again in Settings > Sound.

If you installed the new app in another folder, use that folder in the line.

## Known limits

- A large PDF deck can close the app when Windows has only about 1 GB of free memory left. Close other programs before the show.
- If a video needs more than 3 seconds for its first picture, you see its still picture until then.
- In one automatic test, the sound of a web page stopped on the network output but still played on the PC. Watch the sound at your OMT or NDI receiver.
- Mute on a PowerPoint deck has not been checked by ear yet. Try it before your show.
