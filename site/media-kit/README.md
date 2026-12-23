# Website media kit

Pictures and short clips of a released Bridgecast, taken from the running app with an invented
event ("Fernlight Summit 2027"). Results are never committed: each run uploads them as the
`bridgecast-media` artifact.

## Take them again

```sh
gh workflow run media-kit.yml --ref <branch with this folder> -f version=vX.Y.Z
```

When the run ends (`gh run watch`), fetch the files into an empty folder:

```sh
gh run download <run id> -n bridgecast-media -D <folder>
```

The folder holds PNG and WebP pictures, MP4 and WebM clips, `contact.png` (everything on one
sheet) and `list.md` (what each file shows, size, theme and website section).

## Files

| File                                    | What it does                                                                  |
| --------------------------------------- | ----------------------------------------------------------------------------- |
| `content.mjs`                           | Draws the demo decks, key visuals and video loop from HTML, canvas and ffmpeg |
| `capture.mjs`                           | Drives the built app through the show and saves pictures and clips            |
| `receive.mjs`                           | OMT or NDI receiver, so the senders show a connection                         |
| `contact.mjs`                           | Builds `contact.png`                                                          |
| `../../.github/workflows/media-kit.yml` | Windows runner that does all of the above                                     |

Fonts, all SIL Open Font License, fetched from `@fontsource` at run time: Bricolage Grotesque,
Space Grotesk, Instrument Serif, DM Sans, Fraunces.

## What the runner cannot show

- PowerPoint is not installed, so no PowerPoint deck, native slide show or PowerPoint sound.
  All demo decks are PDF, plus one MP4.
- The runner has one screen. The second display ("Display 2") comes from the app's own test hook;
  the HDMI window and its picture are real.
- The clicker's keyboard hook is the app's fake one. No remote was pressed.
- OMT and NDI senders and receivers are real (official libomt, NDI Runtime from the app's installer
  script), but both ends are on the runner, so nothing crossed a network.
- `capture.mjs` sets `PPT_ENGINE_FAKE=1` so the app does not warn about the missing PowerPoint.
