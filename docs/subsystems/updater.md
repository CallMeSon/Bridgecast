# Subsystem: auto-update

Bridgecast updates itself from GitHub Releases with `electron-updater`, without
interrupting a show.

## Pieces

| Module                                                             | Responsibility                                                |
| ------------------------------------------------------------------ | ------------------------------------------------------------- |
| `src/main/updater/manager.ts`                                      | `UpdateManager`: state machine, auto-download, install gating |
| `src/main/updater/electron-engine.ts`                              | The real engine over `electron-updater`                       |
| `src/main/updater/fake-engine.ts`                                  | Fake engine for e2e (`PPT_UPDATE_FAKE=1`)                     |
| `src/shared/update.ts`                                             | `UpdateStatus`, version comparison, `canInstallNow`, defaults |
| `src/renderer/src/update-ui.ts`                                    | Status → copy/model for the UI                                |
| `src/renderer/src/components/UpdateBanner.tsx`, `ReleaseNotes.tsx` | UI surfaces                                                   |
| `electron-builder.yml`                                             | `publish: github` (owner `CallMeSon`, repo `Bridgecast`)      |

## Behavior

- **Check**: at start and every 6 hours. A failed check is silent (logged only).
- **Announce**: a newer stable version shows its version and plain release notes in the
  header chip, under the header, and in Settings → Updates and version ("What's new").
- **Download**: by itself while nothing is on air. A version found during a show waits
  until Program is off air; the operator may still click Download during a show.
- **Install**: when Bridgecast is closed with nothing on air. "Restart and install"
  installs at once; it is refused while anything is on air, and closing the app while on
  air never installs.
- **Skip**: hides a version from future announcements, also after its download. A manual
  check brings it back.
- **Disable**: `BRIDGECAST_NO_UPDATE_CHECK=1`.

Platform notes:

- Dev builds and macOS show no update UI.
- Windows uses the NSIS installer (`latest.yml`).
- Linux AppImage updates itself; a `.deb` install checks and downloads the newer `.deb`
  in the background and installs it with `dpkg` on "Restart and install" or on close,
  which asks for the administrator password. `.deb` installs of 0.1.4 or older have no
  updater and need one manual install first.

## State machine (UpdateManager)

```
idle ──check──▶ checking ──▶ idle (nothing / not newer / skipped)
  │                 └─────▶ available ──autoDownload (off air)──▶ downloading ──▶ ready
  │                              ▲                                   │
  │                              └──────────── error ◀────────────────┘
  └── unsupported (dev / macOS / no updater)
```

- `available` is kept while the operator decides (Download, Skip).
- `error` keeps the version and notes so "Try again" works.
- `ready` installs on quit when `setInstallOnQuit` is enabled and nothing is on air.
- `manual` checks un-skip a version; scheduled checks honor the skip.

The exact `UpdateStatus` union is in `src/shared/update.ts` and is the source of truth.

## Settings

`Settings.updates` (see `DEFAULT_UPDATES` and `sanitizeUpdates` in
`src/shared/update.ts`): one field, `skippedVersion`, stored in
`settings.json` with the rest of the machine settings.

## Release dependency

Releases are per OS: the updater takes the newest release that carries its own feed file
(`newestReleaseFor` in `src/shared/update.ts`). A release needs the right metadata: `latest.yml` + blockmap for
Windows, `latest-linux.yml` for Linux, attached to the same `vX.Y.Z` tag as the installers.
See [`README.md`](../../README.md) ("Releases") and `scripts/release.mjs`.

## Tests and status

- Unit: `src/main/updater/manager.test.ts`, `src/shared/update.test.ts`.
- E2E: `npm run test:e2e:update` with the fake engine.
- The real download, hash check and NSIS/AppImage install are **not yet verified on
  Windows**; the `.deb` check/download was run against a real release but the `dpkg`
  install step is unverified. See [`test-checklist.md`](../test-checklist.md).
