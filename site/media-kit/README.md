# Website media kit

Pictures and short clips of a released Bridgecast, taken from the running app with an invented
event ("Fernlight Summit"). Results are never committed: each run uploads them as the
`bridgecast-media` artifact.

## How to run it

The workflow starts by hand only. It takes about 12 minutes, all on a GitHub Windows runner:

```sh
gh workflow run media-kit.yml --ref site/app-pictures -f version=v0.6.1
```

Use a later release tag in `version` to photograph a later app. When the run ends (`gh run watch`),
fetch the files into an empty folder:

```sh
gh run download <run id> -n bridgecast-media -D <folder>
```

The folder holds PNG and WebP pictures, MP4 and WebM clips, `contact.png` (everything on one
sheet) and `list.md` (what each file shows, size, theme and website section). The artifact is
kept for 14 days. A failed step is listed at the end of `list.md`; the other files are still
uploaded.

A new app version can move a control the script presses. The failed step's name in the run log
says which one.

## Shots that work

Last full run on v0.6.1: every step passed. Console pictures are dark and light at 2x; each has a
matching `-audience` picture from the HDMI output window.

| Shot                                      | 1920x1080 | 1440x900 |
| ----------------------------------------- | --------- | -------- |
| `live`, `preview`, `keyvisual`, `freeze`  | yes       | yes      |
| `black`, `lineup`, `home`, `sound`        | yes       | yes      |
| `led-wide` (2520x1080 canvas)             | yes       | yes      |
| `menu-canvas`, `menu-canvas-wide`         | yes       | no       |
| `menu-hdmi`, `menu-omt`, `menu-ndi`       | yes       | no       |
| `menu-sound`, `clicker-ask`, `clicker-on` | yes       | no       |
| `files-drop`                              | yes       | no       |

Panels cut out alone (`panel-*`): Program, Info, Slide strip, Decks, Deck settings, transport,
output chips, audio mixer and the canvas, HDMI, OMT, NDI and Sound menus.

Clips (`clip-next-*`, `clip-keyvisual-*`): console, audience and both side by side, 7 s.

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

## Missing, and why

- PowerPoint decks, native slide show, PowerPoint sound and speaker notes: the runner has no
  PowerPoint. All demo decks are PDF, plus one MP4. The Notes panel is therefore not shown.
- Web decks and pictures of an import in progress: not scripted.
- A smooth fade: `clip-next-*` has only about two in-between frames per fade, because the runner
  has no GPU and records two windows at once. Record on a PC with a GPU if the site needs more.

## What is staged

- The runner has one screen. The second display ("Display 2") comes from the app's own test hook;
  the HDMI window and its picture are real.
- The clicker's keyboard hook is the app's fake one. No remote was pressed.
- OMT and NDI senders and receivers are real (official libomt, NDI Runtime from the app's installer
  script), but both ends are on the runner, so nothing crossed a network.
- The file held over the Decks panel is a drag event sent by the script.
- `capture.mjs` sets `PPT_ENGINE_FAKE=1` so the app does not warn about the missing PowerPoint.

## App faults that show in pictures

- The Decks panel shows a stored file ID under the key visual (issue #112).
- Header tabs overlap at 1440x900 with four events open (issue #200), and an on-air tab open alone
  is cut to "Fernli...". The script keeps two tabs open to avoid both.
- The Audio layout cuts the deck count to "5 de..." in the Decks panel.
