# Tauri Updater: Signing Key and Test Release Guide (Owner)

The Tauri build (`Bridgecast Tauri`, identifier `com.bridgecast.tauri`) uses the official
`tauri-plugin-updater` behind Bridgecast's `update-rs` state machine and update UI. It installs
into its own folder and stores data in `%APPDATA%\bridgecast-tauri`, never replacing or touching
the installed Electron `Bridgecast` app.

Updates stay disabled (`unsupported`) until the public key is filled into
`tauri/src-tauri/tauri.conf.json`.

## Feed design (GitHub test prereleases)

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

## 1. Generate the signing keypair (once, on your own PC)

Run from the repo root (choose a strong password and store the private key outside the repo,
e.g. `%USERPROFILE%\.tauri\bridgecast-tauri.key`):

```powershell
npx --prefix tauri tauri signer generate -w "$env:USERPROFILE\.tauri\bridgecast-tauri.key"
```

This creates:
- `bridgecast-tauri.key` — **private key**. Keep it secret; never commit it to git.
- `bridgecast-tauri.key.pub` — **public key** (base64 text printed by the command too).

## 2. Back up the private key

Save `bridgecast-tauri.key` and its password in your password manager (and/or an encrypted offline
backup). If the private key is lost, already-installed Tauri builds cannot verify future updates
and must be reinstalled by hand.

## 3. Configure the public key in `tauri.conf.json`

Paste the single-line base64 public key string printed by `tauri signer generate` into
`tauri/src-tauri/tauri.conf.json`:

```json
"plugins": {
  "updater": {
    "pubkey": "<PASTE PUBLIC KEY HERE>",
    "endpoints": []
  }
}
```

Leave `"endpoints": []` — the engine resolves the newest `tauri-v*` prerelease's
`latest-tauri.json` URL dynamically at check time.

## 4. Build and sign a Tauri test release locally

In PowerShell, load the private key and password into your current shell only, then build:

```powershell
$env:TAURI_SIGNING_PRIVATE_KEY = Get-Content -Raw "$env:USERPROFILE\.tauri\bridgecast-tauri.key"
$env:TAURI_SIGNING_PRIVATE_KEY_PASSWORD = "<your password>"
cd tauri
npm run tauri:build
```

Tauri writes the Windows NSIS installer and its `.sig` signature file under
`C:\Users\PC\.cache\bridgecast-target\release\bundle\nsis\`.

## 5. Publish a GitHub test prerelease (when ready)

Create `latest-tauri.json` pointing at the installer URL with the `.sig` contents:

```json
{
  "version": "0.2.0-test.1",
  "notes": "Short release notes here",
  "pub_date": "2026-12-21T00:00:00Z",
  "platforms": {
    "windows-x86_64": {
      "signature": "<contents of the .sig file>",
      "url": "https://github.com/CallMeSon/Bridgecast/releases/download/tauri-v0.2.0-test.1/Bridgecast.Tauri_0.2.0-test.1_x64-setup.exe"
    }
  }
}
```

Publish with `--prerelease` (never Latest, and never attach `latest.yml` or `latest-linux.yml`):

```powershell
gh release create tauri-v0.2.0-test.1 --prerelease --title "Bridgecast Tauri 0.2.0-test.1" --notes "Test release" latest-tauri.json "<path-to-setup.exe>" "<path-to-setup.exe.sig>"
```
