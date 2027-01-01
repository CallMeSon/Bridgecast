<img src="resources/brand/bridgecast-mark.svg" alt="Bridgecast" width="64">

# Bridgecast

From slide to screen, live.

An Electron application with React and TypeScript

## Documentation

Developer documentation lives in [`docs/`](docs/index.md): architecture, code map, domain
model, data and storage, IPC, development guide and one file per subsystem. Product
behavior is in [`FEATURES.md`](FEATURES.md), scope and UX rules in [`PRODUCT.md`](PRODUCT.md),
the UI rules in [`DESIGN.md`](DESIGN.md), and `docs/superpowers/` keeps the historical specs,
plans and notes.

## Recommended IDE Setup

- [VSCode](https://code.visualstudio.com/) + [ESLint](https://marketplace.visualstudio.com/items?itemName=dbaeumer.vscode-eslint) + [Prettier](https://marketplace.visualstudio.com/items?itemName=esbenp.prettier-vscode)

## Project Setup

### Install

```bash
$ npm install
```

### Development

```bash
$ npm run dev
```

### Build

```bash
# For windows
$ npm run build:win

# For macOS
$ npm run build:mac

# For Linux
$ npm run build:linux
```

### Windows: web pages (WebView2 helper)

Web decks use a C# helper that hosts a real WebView2 (Microsoft Edge) page per deck, so
"Sign in with Google" and sites that reject embedded browsers work. Build it before
packaging (the installer ships it from `native/web-bridge/bin/Release/net48`):

```bash
$ npm run build:web-bridge        # bash; or build:web-bridge:win in PowerShell/cmd
```

Without the helper (or with `PPT_WEB_BACKEND=electron`) web decks fall back to Electron's
hidden page window. WebView2 Evergreen is part of Windows 10/11 with Edge; a machine
without it also falls back. The helper is never installed on macOS or Linux.

### Linux: PowerPoint files (LibreOffice)

On Linux, `.pptx` / `.ppt` import and the native slide show use LibreOffice Impress instead of
PowerPoint. Install it with the Python bridge dependency and the fonts that PowerPoint decks use:

```bash
sudo apt install libreoffice-impress python3-uno fonts-crosextra-carlito fonts-crosextra-caladea fonts-liberation
```

Videos inside a deck are played by LibreOffice through GStreamer. PowerPoint saves them as H.264/AAC
MP4, and LibreOffice only suggests the decoders, so install them too (without them GStreamer cannot
decode the picture or the sound):

```bash
sudo apt install gstreamer1.0-plugins-good gstreamer1.0-libav
```

Animated slides play in an X11 session and in a Wayland session alike; no "on Xorg" login is
needed. Under Wayland the app runs on Xwayland (it restarts itself with `--ozone-platform=x11`) and
captures the LibreOffice slide show as an X11 window. Only a Wayland session without Xwayland
(`DISPLAY` not set) plays native decks as still slides, and the app says so. **A video inside a
slide is not captured yet**: its sound plays, but the output shows the slide without the video
picture (LibreOffice draws the video in a separate window). Web decks on Linux use the built-in
Electron page window (the same fallback Windows uses without WebView2): nothing extra to install and
no screen-cast permission is asked. Google sign-in is not available there, because the site sees an
embedded browser; on Windows the WebView2 helper is what makes it work. The `.deb` lists LibreOffice, `python3-uno` and the two GStreamer
packages as recommended packages; the AppImage needs them installed on the PC. Integration tests with a real LibreOffice:
`xvfb-run -a npx vitest run test/integration` (skipped when `soffice` is missing).

## OMT native libraries

OMT output (video and sound to vMix / OBS over the LAN) loads two native libraries at run time:
`libomt` and `libvmx`, from the openmediatransport project (MIT; the license files are in
`resources/omt/win` and `resources/omt/linux`). The binaries are NOT committed. Put them in
place before building; the build copies them to `resources/omt/` of the packaged app (see
`extraResources` in `electron-builder.yml`). Without them the build still works (the folder then holds only
the README and licenses; if the folder itself is missing, electron-builder only prints
"file source doesn't exist"); the app then shows "OMT could not start: its library is
missing. Reinstall Bridgecast." when OMT is switched on, and HDMI keeps working.

### Windows

Download the prebuilt NATIVE `libomt.dll` and `libvmx.dll` from the openmediatransport/libomtnet
release (https://github.com/openmediatransport/libomtnet/releases) and copy both into
`resources/omt/win/`, then `npm run build:win`. Not the .NET `libomtnet.dll`: the app calls the
native C API (`libomt.h`) through koffi.

### Linux

Build from source (needs `dotnet-sdk-8.0` and clang; the commits used for the spike are in
`docs/superpowers/notes/omt-spike.md`). From a folder holding the three repos side by side:

```bash
git clone https://github.com/openmediatransport/libvmx    ~/omt-src/libvmx
git clone https://github.com/openmediatransport/libomtnet ~/omt-src/libomtnet
git clone https://github.com/openmediatransport/libomt    ~/omt-src/libomt
(cd ~/omt-src/libvmx/build    && ./buildlinuxx64.sh)   # -> libvmx/build/libvmx.so
(cd ~/omt-src/libomtnet/build && ./buildall.sh)        # must run before libomt
(cd ~/omt-src/libomt/build    && ./buildlinuxx64.sh)   # -> libomt/bin/Release/net8.0/linux-x64/native/libomt.so
cp ~/omt-src/libomt/bin/Release/net8.0/linux-x64/native/libomt.so \
   ~/omt-src/libvmx/build/libvmx.so  resources/omt/linux/
npm run build:unpack   # dist/linux-unpacked/resources/omt now holds both libraries
```

Keep `libomt.so` and `libvmx.so` side by side. For `npm run dev` (unpackaged) point
`PPT_LIBOMT_DIR` at the folder holding them.

### NDI Runtime

NDI output (video and sound to vMix / OBS / NDI Monitor over the LAN; not yet verified on Windows or with a real receiver, see `docs/test-checklist.md`) was removed on 2026-10-08
because of SDK licensing and re-added on 2026-10-27 without bundling anything from NewTek / Vizrt.
Bridgecast never ships the NDI Runtime. The Windows installer (`build/installer.nsh`,
`build/install-ndi-runtime.ps1`) downloads it from https://ndi.video when it is not installed yet (signature check and fallback not yet verified on Windows, see `docs/test-checklist.md`);
if that fails the install continues and the app shows "NDI could not start: the NDI Runtime is not
installed" when NDI is switched on (HDMI and OMT keep working). The installer is per-user, so the NDI Runtime installer needs admin and Windows shows a UAC prompt
even for a silent (`/S`) install. electron-builder runs the custom step after the app files are
copied, so answering No to the "continue without NDI" prompt ends the installer on a failed page
instead of cleanly cancelling (the files may stay installed). On a development machine install
the NDI Runtime yourself from ndi.video; the app looks for it at run time through koffi.

NDI® is a registered trademark of Vizrt NDI AB.

### Tests

`npm run test:e2e:network` runs the OMT and NDI end-to-end checks with recording fakes in place of
the native libraries (`PPT_OMT_FAKE=1`, `PPT_NDI_FAKE=1`; `PPT_NDI_FAKE=missing` simulates an absent
NDI Runtime), so it needs no native library. It covers both protocols on together, NDI switched
off and on, 60 fps, a 3840×1080 canvas and the missing-runtime case.

`npm run test:e2e:native` runs the native slideshow end-to-end checks with the in-memory FakeEngine
(`PPT_ENGINE_FAKE=1`) instead of PowerPoint: click steps, engine crash and fallback to the slide
PNG, Edit in PowerPoint while live, vector PDF decks and a broken PDF. The PowerPoint bridge, the
window capture and the sound pipe only run on Windows and are not covered; see the "Putar PPT asli"
section of `docs/test-checklist.md`.

## Releases

Windows and Linux are released **separately**, each from its own OS, to GitHub release `vX.Y.Z`.
The Linux release also carries a `.deb`; from the version after 0.1.4 it updates itself like
the AppImage (the install asks for the administrator password; older `.deb` installs need one
newer `.deb` installed by hand), and macOS builds are not published.

1. Bump `"version"` in `package.json` and add a `## [X.Y.Z] - YYYY-MM-DD` section to
   `CHANGELOG.md`. Its newest version section becomes the release notes operators see under
   Settings > Updates and version as "What's new".
2. Commit on the release branch with a clean tracked tree, then run `npm run release:win` on
   Windows or `npm run release:linux` on Linux. It builds with publishing disabled, checks
   that the installer, update metadata (`.yml`) and blockmap exist in `dist/`, and attaches them
   to release `vX.Y.Z` (creating it the first time, uploading with `--clobber` afterwards).
   A version does not have to exist for both OSes: the updater of each OS picks the newest
   release that carries its own feed file (`latest.yml` on Windows, `latest-linux.yml` on Linux),
   so a Windows-only release does not break Linux users, and the reverse. If both OSes ship the
   same version, run both scripts; they upload into the same `vX.Y.Z`.
   After publishing: `node scripts/release.mjs --check X.Y.Z` checks the files of the OS you are
   on (`--win` / `--linux` to name one). Announce the release only after it passes.
3. `npm run release` alone is a dry run: it prints the commands without building or publishing.
   Use `npm run release -- --branch <name>` when the release branch is not `main`, and
   `--win` / `--linux` to pick one platform. `--publish` is required to run anything.
   `--check X.Y.Z` only reads the GitHub release and reports whether it is complete.

The repository must be public and `gh` must be signed in with permission to create releases before
the first publish. Windows needs the PowerPoint bridge (`npm run build:bridge`) and the OMT
binaries; Linux needs the OMT libraries (see above). A failed GitHub check is silent in the app.
