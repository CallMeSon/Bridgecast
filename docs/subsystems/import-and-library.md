# Subsystem: imports and the library

How files become decks, and how `Library` stores them without losing data.

## Supported inputs

| Input                                                            | Becomes                                                        |
| ---------------------------------------------------------------- | -------------------------------------------------------------- |
| `.pptx`, `.ppt`                                                  | A PowerPoint deck (slides, notes, click counts, hidden slides) |
| `.pdf`                                                           | A PDF deck (vector pages + PNG slides)                         |
| Folder of `page-NN.png` + `page-NN.mp4`                          | A video-slide deck                                             |
| Single video: `.mp4`, `.m4v`, `.webm`, `.mov`, `.mkv`            | A media deck: one video slide with a poster                    |
| Image: `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.bmp`, `.avif` | A one-slide image deck                                         |
| Web address                                                      | A web deck (see [web-decks.md](web-decks.md))                  |

Everything is also stored as PNG slides (`IMPORT_WIDTH` = 1920 px wide on import): the
PNG is the fallback that guarantees _never black, never desktop_.

## Pieces

| Module                                                   | Responsibility                                                    |
| -------------------------------------------------------- | ----------------------------------------------------------------- |
| `src/main/import/index.ts`                               | Dispatcher: decides pptx / pdf / folder / video / image           |
| `src/main/import/pptx.ts`                                | Windows PowerPoint import through COM (`scripts/export-pptx.ps1`) |
| `src/main/import/pptx-clicks.ts`                         | Click animations and hidden slides from the PPTX XML              |
| `src/main/import/libreoffice.ts`                         | Linux import through LibreOffice, installed fonts                 |
| `src/main/import/mac-convert.ts`                         | macOS: PowerPoint → PDF, else Keynote, else LibreOffice           |
| `src/main/import/pdf-source.ts`                          | Stores a PDF as a vector deck's source                            |
| `src/main/import/folder.ts`                              | Video-slide folders                                               |
| `src/main/import/video-file.ts`                          | Single video file                                                 |
| `src/main/import/grab-poster.ts`                         | Poster frame                                                      |
| `src/main/import/page-staging.ts`                        | Batches rendered page PNGs to disk                                |
| `src/main/import/rendered-fields.ts`                     | Validates a renderer-rendered deck payload                        |
| `src/main/import/types.ts`                               | `ImportedDeck`                                                    |
| `src/main/import-queue.ts`                               | Serializes imports (one at a time)                                |
| `src/main/library.ts`                                    | Disk storage and integrity                                        |
| `src/renderer/src/import/pdf.ts`, `image.ts`, `scale.ts` | Renderer rendering (pdf.js, image → PNG)                          |
| `src/renderer/src/media-probe.ts`                        | Probes a video in the renderer (`<video>` + blob URL)             |

## Flow

```
operator: Add files / drag & drop / New event
   │
   ▼
renderer decides what it can render itself:
   PDF ──▶ pdf.js pages ──▶ stagePage(batch, png) … ──▶ addRendered({staged, sourcePath})
   image ─▶ canvas → PNG ─────────────────────────────▶ addRendered(...)
   video ─▶ <video> probe (duration, size, poster) ───▶ addMedia(...)
   PPTX ──▶ importDecks(eventId, [{id, path}]) to main
   │
   ▼
ImportQueue (serial)
   │
   ▼
import/index.ts ──▶ pptx / folder / … ──▶ ImportedDeck
   │
   ▼
Library.addDeck(): copy slides + source files, write deck.json, thumbnails
   │
   ▼
import:progress broadcasts ──▶ deck row progress bar / error
```

## Per-platform PowerPoint import

| Platform | What happens                                                                                                                                                                          |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Windows  | PowerPoint COM exports the deck (PNG + notes + PDF) via `scripts/export-pptx.ps1`                                                                                                     |
| Linux    | `lo-bridge` converts/opens it in LibreOffice; Settings → PowerPoint files chooses `.odp` (default) or the file as imported                                                                      |
| macOS    | `convertPptx` in main: PowerPoint → PDF, else Keynote, else LibreOffice; the renderer draws the pages. With PowerPoint for Mac the deck keeps its PowerPoint file and can play native |

`original.<ext>` is always the file as imported and is never modified; `source.<ext>` is
the working copy a show opens.

## Library responsibilities

`src/main/library.ts`:

- events: list, create, archive, rename, canvas, saved outputs, KV;
- decks: add, list, get, rename (≤ 120 code points), remove, reorder decks and slides;
- sections: add, rename, remove, reorder through `OrderItem`s;
- per-deck: fit, audio, playback mode;
- thumbnails (320 px JPEG, one job per file, 50 ms apart);
- orphan decks: find deck folders no event lists, restore them;
- event ownership of a deck (`eventOfDeck`), used to resolve the air event;
- integrity: UUID check on every deck path, atomic JSON writes, cached `deck.json`
  parses, sanitized reads.

Detail of the folder layout is in [data-and-storage.md](../data-and-storage.md).

## Constraints and limits

- One import request holds at most **200 files** (`MAX_FILES`).
- PPTX import width is **1920 px**.
- KV images: PNG/JPG/JPEG/WebP, at most **50 MB**, stored under a new UUID name every
  upload so a URL never shows an older image.
- Video slides only play when the codec is playable (H.264 MP4 or WebM reliably); anything
  else is refused at import with a message instead of failing on air.
- Imports are slower while a show runs: conversion happens off the main loop where
  possible, and the queue keeps one at a time.
- The first PowerPoint import may ask for permission (Automation on macOS, COM on
  Windows).

## Progress and errors

`import:progress` broadcasts `{ id, name, percent, status: 'busy' | 'done' | 'error',
message? }`. The deck row shows a progress bar while busy and an error with the recovery
action when it fails. A failed import never leaves a half deck: `Library.replaceDeckFiles`
swaps files with a backup and restores them on failure.

## Tests

- Unit: `src/main/import/*.test.ts`, `import-queue.test.ts`, `library.test.ts`,
  `src/renderer/src/import/pdf.test.ts`, `image.test.ts`,
  `src/main/import/page-staging.test.ts`.
- E2E: `smoke.mjs` (import of fixtures), `journey-show.mjs` (video decks), `new-event.mjs`
  (import from the New event dialog), `import-lag.mjs` (responsiveness during import).
- Fixtures live in `fixtures/` (`sample.pdf`, `sample-4x3.pdf`, `sample-4x3.pptx`,
  `sample-12.pptx`).
