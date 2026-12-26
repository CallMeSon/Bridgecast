# Bridgecast documentation

Bridgecast is an Electron + React + TypeScript operator console for live events: one
operator window keeps every deck of an event in one library and puts the live slide
("Program") fullscreen on a second display over HDMI, and optionally sends the same
picture and sound over the LAN (OMT, NDI).

This folder is the developer documentation. It describes how the project is built and
how its pieces fit together. Product behaviour is not repeated here:

- [`FEATURES.md`](../FEATURES.md): index of every operator-visible feature; one file per area
  in [`features/`](features/), with acceptance criteria and the tests that guard them.
- [`PRODUCT.md`](../PRODUCT.md): users, scope, non-goals, "never on screen" rules, platform
  support, UX rules.
- [`DESIGN.md`](../DESIGN.md): UI tokens and prohibitions.

## Start here

| I want to…                          | Read                                                                 |
| ----------------------------------- | -------------------------------------------------------------------- |
| Understand the whole system         | [architecture.md](architecture.md)                                   |
| Find the file that does X           | [code-map.md](code-map.md)                                           |
| Learn the terminology (take, HOLD…) | [domain-model.md](domain-model.md)                                   |
| Know what is stored on disk         | [data-and-storage.md](data-and-storage.md)                           |
| Add or change an IPC channel        | [ipc.md](ipc.md)                                                     |
| Set up, run, test or release        | [development.md](development.md)                                     |
| Work on the Program and HDMI output | [subsystems/program-output.md](subsystems/program-output.md)         |
| Work on OMT or NDI                  | [subsystems/network-output.md](subsystems/network-output.md)         |
| Work on web decks                   | [subsystems/web-decks.md](subsystems/web-decks.md)                   |
| Work on native PowerPoint playback  | [subsystems/native-slideshow.md](subsystems/native-slideshow.md)     |
| Read PPT player requirements (planned) | [ppt-player/requirements.md](ppt-player/requirements.md)          |
| Understand how PPT player works (planned) | [ppt-player/how-it-works.md](ppt-player/how-it-works.md)       |
| Read the DeckCraft go/no-go decision | [ppt-player/decision.md](ppt-player/decision.md)                    |
| Work on imports and the library     | [subsystems/import-and-library.md](subsystems/import-and-library.md) |
| Work on sound                       | [subsystems/audio.md](subsystems/audio.md)                           |
| Work on the operator console        | [subsystems/operator-ui.md](subsystems/operator-ui.md)               |
| Work on auto-update                 | [subsystems/updater.md](subsystems/updater.md)                       |

A reading order for someone new to the codebase:
`architecture.md` → `domain-model.md` → `code-map.md` → the subsystem you will touch.

## Reference documents that already exist

| Document                                                  | What it covers                                                                         |
| --------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| [`README.md`](../README.md)                               | Install, dev, build, native dependencies (web-bridge, LibreOffice, OMT, NDI), releases |
| [`FEATURES.md`](../FEATURES.md), [`features/`](features/) | Per-feature behaviour (source of truth), checked by `npm run check:features`           |
| [`PRODUCT.md`](../PRODUCT.md)                             | Users, scope, non-goals, UX rules, platform support                                    |
| [`AGENTS.md`](../AGENTS.md)                               | Rules for agents working in this repo                                                  |
| [`DESIGN.md`](../DESIGN.md)                               | Design tokens, layout, components and visual rules                                     |
| [`CHANGELOG.md`](../CHANGELOG.md)                         | Release notes, newest first                                                            |
| [`docs/test-checklist.md`](test-checklist.md)             | Field checks run by hand on Windows (and Linux/macOS)                                  |
| [`docs/brand/`](brand/)                                   | Brand and voice                                                                        |
| [`docs/superpowers/`](superpowers/)                       | Historical specs, implementation plans and handoff notes (many in Indonesian)          |

`docs/superpowers/` is a development trail, not current documentation: a spec or plan
there describes the moment it was written. When this documentation and a superpowers
document disagree, trust the code, then `FEATURES.md`, then this documentation.

## Conventions

- Applies to Bridgecast **0.4.x** (December 2026) unless a document says otherwise.
- Code paths are written as `src/main/...` relative to the repository root.
- "Not verified" means implemented but not yet checked on real hardware by a person; the
  affected document says so next to the claim, like the product docs do.
- Documentation is in English, like the UI copy and the code comments. Handoff notes in
  `docs/superpowers/` are often Indonesian and stay as they are.

## Keeping it current

When behavior changes, update the owning document in the same change:

- a new IPC channel: [ipc.md](ipc.md)
- a new module or moved file: [code-map.md](code-map.md)
- a new state/term: [domain-model.md](domain-model.md)
- a new file on disk or a settings field: [data-and-storage.md](data-and-storage.md)
- operator-visible behaviour: the area file in [features/](features/) (owner approval needed to
  change or remove it)
- a change in how a show runs: the matching file under [subsystems/](subsystems/)
