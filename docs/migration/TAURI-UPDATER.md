# Tauri app: releases and updates

The Tauri build (`Bridgecast Tauri`, identifier `com.bridgecast.tauri`) uses the official
`tauri-plugin-updater` behind Bridgecast's `update-rs` state machine and update UI. It installs
into its own folder and stores data in `%APPDATA%\bridgecast-tauri`, never replacing or touching
the installed Electron `Bridgecast` app.

## Make a release

1. Set the version in `tauri/package.json`, `tauri/package-lock.json`, `Cargo.toml`, `Cargo.lock`
   and `tauri.conf.json` (the last three in `tauri/src-tauri/`), and write
   `tauri/RELEASE_NOTES.md` for it. The notes start with "Bridgecast Tauri <version> " and hold this
   version only; the release page and the app show them. One line per paragraph or bullet, no HTML.
2. Merge that into `main`, then start the workflow **Tauri installer** on `main` with `release` on.
   When the installer is built, the job `sign` waits for the owner: open the run on GitHub, **Review
   deployments**, tick `release`, **Approve and deploy**. Without the approval nothing is signed and
   there is no draft.
   The workflow stops when the branch is not `main`, when `tauri-v<version>` exists already (a draft
   counts), when the notes do not name the version, or when the signature of the installer does not
   fit the public key in `tauri.conf.json` or does not name the version (`scripts/tauri-release.mjs`).
3. Read the draft prerelease `tauri-v<version>` and publish it. Keep it a prerelease, never Latest.
   It holds the installer, its `.sig` and `latest-tauri.json`, never `latest.yml`. Installed apps
   find it once it is published.
4. Delete old `tauri-v*` releases (below).

With `release` off the same workflow builds an unsigned installer for a test, from any branch.

## The signing key

The owner made the key pair on 2 January 2027. The secret half is `TAURI_SIGNING_PRIVATE_KEY` in the
GitHub environment `release`, which gives it to `main` only and only after the owner's approval; it
has no password. Only the job `sign` uses that environment. It gets the finished installer, runs no
build, no install scripts and no actions from others, and signs with the Tauri CLI of
`tauri/package-lock.json`. Never put the key into a repository secret: every workflow could read it.

The signature also names the version (`--app-version`). With `requireSignedVersion` in
`tauri.conf.json` the app refuses a signature that names no version or another one.

The public half is `plugins.updater.pubkey` in `tauri.conf.json`. `endpoints` stays `[]`, because the
app looks for the newest release itself. If the secret key is lost or changed, installed apps refuse
every later update and have to be installed again by hand.

## Feed design (GitHub prereleases)

GitHub's `/releases/latest` endpoint skips prereleases and belongs to the shipping Electron app.
Instead, `TauriUpdateEngine` queries:

```text
GET https://api.github.com/repos/CallMeSon/Bridgecast/releases?per_page=100&page=1   (then page=2, ...)
```

Tauri reads every page until one comes back with fewer than 100 releases, at most 5 pages.

and selects only the highest non-draft **prerelease** whose:

1. Tag starts with `tauri-v` (e.g. `tauri-v0.2.0-test.1` or `tauri-v0.2.0`).
2. Assets include `latest-tauri.json` (standard Tauri v2 static updater JSON manifest).

### Keep old `tauri-v*` releases deleted (Electron 0.6.1 reads only 30 releases)

The shipped Electron 0.6.1 asks GitHub for `releases?per_page=30` and nothing else. GitHub lists
newest first, so if more than 29 `tauri-v*` releases are newer than the newest Electron release,
the Electron release falls off that page and every installed Electron app silently stops seeing
updates. **Delete old `tauri-v*` releases (and their tags) after each new one** and keep at most
20. The Tauri updater logs `[update] N tauri-v releases exist (keep at most 20)...` on every
check once there are more. `src/shared/update.test.ts` pins the 30-release window.

Electron's `newestReleaseFor` rejects prereleases, non-`vX.Y.Z` tags, and releases without
`latest.yml` / `latest-linux.yml`, so neither app can ever pick up the other's releases.

## Install and quit order

"Restart and install" (and a normal quit with a downloaded update) never starts the installer
first. On Windows `tauri-plugin-updater` runs the installer with `ShellExecuteW` and then calls
`std::process::exit(0)`, which would skip every cleanup. So the app quits normally (PowerPoint
volume restored, slide show, web and clicker helpers, network output, data-folder lock file
released) and `UpdateManager::finish_quit` runs the installer as the very last step of the
`RunEvent::Exit` handler. Nothing installs while a slide, KV or web page is on air: the check is
made at the click, at the start of the quit and once more right before the installer starts. Settings
are written to disk when they change, so there is nothing left to flush at quit.

## Download timeouts

The 15 s `HTTP_TIMEOUT` limits only the releases listing and the `latest-tauri.json` manifest. The
installer download has no total limit; it fails only if the connection cannot open or no bytes
arrive for 30 s. (`tauri-plugin-updater` 2.14.1 already leaves the download without a total limit;
a test with a slow local feed pins it, so a plugin upgrade that changes it fails the unit tests.)
