# Data and storage

Everything Bridgecast remembers lives in one **user data folder**. It is also the
library root: events, decks, KV images, settings and browser profiles are siblings.

## Where the folder is

| Run                                               | Folder                     |
| ------------------------------------------------- | -------------------------- |
| Installed app                                     | `<appData>/bridgecast`     |
| Development (`npm run dev`, e2e without override) | `<appData>/bridgecast-dev` |
| `PPT_SHARE_USER_DATA` set                         | exactly that folder        |

`<appData>` is Electron's `appData`: `%APPDATA%` on Windows, `~/.config` on Linux,
`~/Library/Application Support` on macOS. The dev folder is separate so a development
run never touches an installed operator's library. One instance runs per data folder
(a second launch focuses the first).

Override it for tests or for a second library:

```bash
PPT_SHARE_USER_DATA=/path/to/folder npm run dev
```

## Folder layout

```
<userData>/
├── events.json                  # the event list: names, deck order, sections, KV, canvas, outputs
├── settings.json                # machine settings (see below)
├── decks/
│   └── <deck-uuid>/
│       ├── deck.json            # DeckMeta: name, source kind, slide list, fit, audio, playback…
│       ├── 001.png 002.png …    # one PNG per slide (1920 px wide on import)
│       ├── 003.mp4 …            # optional video for a video slide
│       ├── thumbs/
│       │   └── 001.jpg …        # 320 px strip thumbnails
│       ├── source.<ext>         # working copy the show opens (.pptx/.ppt/.odp/.pdf/…)
│       ├── source.pdf           # PDF export kept for Vector playback (PowerPoint decks)
│       ├── source.pristine      # hash of the converted working copy (not "edited" just because it differs)
│       ├── original.<ext>       # the file as imported; never modified
│       ├── edit.<ext>           # working copy while "Edit in PowerPoint/LibreOffice" is open
│       └── edit.stale           # an old edit copy that could not be deleted yet
├── kv/
│   └── <event-uuid>/
│       ├── <uuid>.png|jpg|webp  # the event's key visual
│       └── thumbs/<file>.jpg
├── web-profile/                 # web deck browser profile (logins, cookies), one per profile name
├── lo-profile/                  # LibreOffice profile used by lo-bridge (Linux)
├── PowerPoint export/           # PowerPoint's export working folder (macOS permission target)
├── web.log                      # web deck diagnostics (helper lifecycle, loads, HOLD)
├── desktop-guard.json           # GNOME settings saved before the HDMI desktop guard changed them
└── Local Storage/               # legacy renderer storage, migrated and still read for old prefs
```

Outside this folder, `%LOCALAPPDATA%\Bridgecast\audio-restore.json` (Windows) stores the
PowerPoint audio level/mute to restore after a helper exit (see
`native/ppt-bridge/README.md`).

## events.json

An array of `EventMeta` (`src/shared/types.ts`):

```jsonc
{
  "id": "<uuid>",
  "name": "Opening Keynote",
  "deckIds": ["<deck-uuid>", "…"],
  "sections": [{ "id": "<uuid>", "name": "Part 1", "at": 2 }],
  "kv": "<uuid>.png",
  "kvName": "Opening.png",
  "canvas": { "width": 3840, "height": 2160 },
  "outputs": { "hdmi": true, "omt": false, "ndi": false },
  "createdAt": 1760000000000,
  "lastOpened": 1760000000000,
  "archived": true
}
```

- `sections[].at` is an index into `deckIds`: the section starts before that deck.
- `kvName` is the name of the file the operator chose; a `kv` from an older version has none.
- `kv`, `canvas`, `outputs`, timestamps and `archived` are optional.
- If the file cannot be parsed the app refuses to start that part with a user-facing error
  ("events.json is damaged … restore it from a backup, or delete the file to start over"),
  instead of silently losing the library. Keep backups.
- Invalid entries are sanitized on load, dropped one by one, never trusted.

## deck.json

A `DeckMeta`:

| Field          | Meaning                                                                 |
| -------------- | ----------------------------------------------------------------------- |
| `id`           | UUID (checked on every path that builds a folder)                       |
| `name`         | Display name, at most 120 code points                                   |
| `source`       | `pptx` \| `pdf` \| `folder` \| `image` \| `web` \| `media`              |
| `width/height` | Slide size in pixels (used for Fit and content-only output)             |
| `slides`       | `SlideMeta[]`: PNG file, notes, optional video/duration, clicks, hidden |
| `fit`          | `fit` \| `fill` \| `stretch` (absent = fit)                             |
| `audio`        | `{ volume: 0–400, muted }` (absent = full volume)                       |
| `playback`     | `native` \| `vector` \| `images` (absent = images)                      |
| `importStatic` | the imported file had no animation/media                                |
| `eventId`      | event that owned the deck when it was stored (orphan recovery)          |
| `web`          | for web decks: `{ url, zoom?, profile? }`                               |

Slide PNG file names never change for a slide; reordering only changes their order in
`deck.json`. That is why `slide://<deckId>/<file>` URLs are stable.

## settings.json

Machine-wide `Settings` (`src/shared/settings.ts`), sanitized field by field on load and
on save. A missing or corrupt file gives the defaults, never an error.

| Key               | Default                                                                          | Meaning                                             |
| ----------------- | -------------------------------------------------------------------------------- | --------------------------------------------------- |
| `hdmi`            | `{ enabled: false, displayId: null }`                                            | Output on/off and target display                    |
| `autoAdvance`     | `false`                                                                          | Next may leave the live deck                        |
| `audio`           | device `null`, monitor `null`, not muted, master 100, route `local`, monitor off | Sound settings                                      |
| `canvas`          | `1920×1080`                                                                      | Machine default canvas                              |
| `omt`             | disabled, fps 30, name from hostname                                             | OMT sender settings                                 |
| `ndi`             | disabled                                                                         | NDI sender settings                                 |
| `sendContentOnly` | `true`                                                                           | Network sends the slide without Fit bars            |
| `pptImportFormat` | `odp` (Linux)                                                                    | Convert imported PPTX to .odp or keep as imported   |
| `webChrome`       | `false` (Linux)                                                                  | Host web decks in the PC's Chrome                   |
| `globalClicker`   | `true`                                                                           | Clicker works while Bridgecast is in the background |
| `clickerKeys`     | PageDown/Right/Down, PageUp/Left/Up                                              | Keys taken then                                     |
| `updates`         | `{ skippedVersion: null }`                                                       | The update version the operator skipped             |

## Integrity rules

- **UUID check on every deck path** (`src/main/uuid.ts`): a deck id from the renderer or a
  file can never escape `decks/`.
- **Atomic JSON writes** (temp file + rename): a crash never leaves half an `events.json`
  or `deck.json`.
- **Sanitize on read**: canvas, outputs, sections, audio, web URLs, settings; invalid
  values fall back or are dropped.
- **Never trust the renderer** for a file path: `slide://` is whitelisted by file name and
  checked to stay inside the library.
- **Recovery over loss**: orphan decks are offered back; a damaged `events.json` stops with
  an explanation instead of being overwritten.

## What is safe to delete

| To…                               | Delete                                                                                        |
| --------------------------------- | --------------------------------------------------------------------------------------------- |
| Reset settings only               | `settings.json`                                                                               |
| Remove all web logins             | `web-profile/` (or use Prepare → More → Sign out of all websites while nothing web is on air) |
| Free disk space, keep the library | old `dist/` installers, not the data folder                                                   |
| Start the library over            | the whole data folder (**all events and decks are lost**)                                     |

Before changing or deleting anything in the data folder, close Bridgecast.

## Migrations

- `src/main/migrate-user-data.ts` moves data from an older app-data folder at start.
- `src/main/legacy-storage.ts` copies old renderer `localStorage` preferences once.
- Older builds may not understand newer fields: a build older than 2026-10-27 drops
  canvas/fit/volume, and one before 2026-10-12 drifts section boundaries when decks move (one before 2026-11-27 caps volume at
  100). See "Compatibility" in [`PRODUCT.md`](../PRODUCT.md).
