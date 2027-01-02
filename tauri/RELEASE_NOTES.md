Bridgecast Tauri 0.2.1 is a security update for the new Bridgecast for Windows. Everybody should install it before they import or show the next PowerPoint file.

## New since 0.2.0

- Security: macros in a PowerPoint file do not run any more when Bridgecast imports or shows it. Everything else in a deck plays as before.
- A deck that needs its macros during the show has to be shown in PowerPoint itself.
- Bridgecast now accepts an update only when its signature also names the version.

It still installs beside the old Bridgecast (0.6), keeps its own data and does not replace it. Do not run both at a show: each one would use the second display.

## Install

Windows can show a warning about an unknown publisher, because the installer has no Windows certificate. Click More info, then Run anyway.

If you have 0.2.0, Bridgecast finds this update by itself. It never installs an update while something is on air.

## Bring your events from the old Bridgecast (0.6)

This copies your events, decks, key visuals, settings and layouts. It works only while the new app has no events. It only reads the data of the old app and does not change it. Website logins are not copied.

1. Close the old Bridgecast and the new app.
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
