# Spike: PPTX through PowerPoint for the web (issue #95)

Throwaway code. Nothing here is part of the app (`src/` and the app's `package.json` are untouched).
Electron, MSAL Node and ffmpeg live in this folder's own `node_modules`.

Report (written at the end of the spike): `docs/superpowers/notes/2026-12-office-web-spike.md`.

## What is here

| File | What it does |
|---|---|
| `setup.sh` | one-time: `npm install`, Electron download, sandbox permissions, test media and test deck |
| `run.sh` | virtual display (Xvnc :90) + openbox + PulseAudio + noVNC, and the harness (`./run.sh start`, `app`, `status`, `stop-app`, `stop`) |
| `main.js` | the harness: page window (1920x1080 content), hidden tab-capture recorder, key sender (`sendInputEvent`), delay measurement, memory guard, control API |
| `recorder.html` | tab capture (`getMediaSourceId` + `chromeMediaSource: 'tab'`, the app's own shape), frame-change detector, sound level meter |
| `ctl.js` | command line client of the control API |
| `graph.js` | MSAL Node sign-in (PKCE, personal accounts) and Graph upload / download / delete in the app folder |
| `selftest.html` | local stand-in for a slide show (arrow keys, a video with a 440 Hz tone) to test the harness itself without Microsoft |
| `make-media.js`, `make-pptx.py` | the test deck: `out/bridgecast-spike-test.pptx` (also committed): 5 slides, 11 fade-in click animations, one embedded video (starts on click, with sound) on slide 3; 16 presses of Next from first slide to last |
| `evidence/` | Phase A results: memory use at the sign-in page, local selftest result, screenshot of the sign-in page |

Phase A (this README's scope) is the setup and the check that the sign-in page loads. The seven spike
points are tested in Phase B, after the owner has signed in.

## Safety rules the setup follows

- The remote view (VNC `127.0.0.1:5990`, noVNC `127.0.0.1:6080`) and the control API (`127.0.0.1:9333`)
  listen on **127.0.0.1 only**. No firewall port is opened, no tunnel route is added. There is no
  Chromium remote debugging port at all.
- The remote view has a VNC password (random, 8 characters: the VNC maximum), stored in
  `~/.cache/bridgecast-office-spike/vnc-password.txt` (mode 600). The control API needs a secret header
  from `~/.cache/bridgecast-office-spike/ctl-token` (mode 600).
- Memory guard: when free memory + free swap drops under 400 MB, the harness stops itself
  (two guards: inside `main.js` and `memguard.sh`) and writes `out/MEMGUARD-TRIPPED`.
- The agent never sees your password or tokens. You type them in the remote view. MSAL's token cache is
  in memory only. The browser session (cookies of your sign-in) is stored in
  `~/.cache/bridgecast-office-spike/electron` on the server: delete that folder when the spike is over.

## Open the remote view (SSH tunnel) and sign in

1. On the server, make sure the stack and the harness are running (the agent did this):
   ```bash
   cd ~/apps/Bridgecast/spikes/office-web
   ./run.sh status        # xvnc, openbox, pulse, novnc, app: running
   ./run.sh app           # starts the harness if it is stopped (opens the Microsoft sign-in page)
   ```
2. On **your own computer**, open a tunnel (replace `SERVER` with the server's address; use any free
   local port instead of 6080 if needed):
   ```bash
   ssh -N -L 6080:127.0.0.1:6080 ubuntu@SERVER
   ```
   Leave it running.
3. Read the password on the server (not in any chat):
   ```bash
   cat ~/.cache/bridgecast-office-spike/vnc-password.txt
   ```
4. In your browser open `http://127.0.0.1:6080/vnc.html?autoconnect=1&resize=scale` and enter that password.
   You see a 1920x1200 desktop with one window: the Microsoft sign-in page.
   (A normal VNC client works too: `-L 5990:127.0.0.1:5990`, then connect to `127.0.0.1:5990`.)
5. Click in the window and **sign in with your personal Microsoft account yourself** (email, password,
   any two-step check). Do not send the password to the agent. If Microsoft shows a "this browser is not
   supported" or a block message, take a screenshot and tell the agent: that is the result of spike point 1.
6. After signing in, open OneDrive in that same window (`onedrive.live.com`) and upload
   `out/bridgecast-spike-test.pptx` by hand (copy it to your computer first:
   `scp ubuntu@SERVER:apps/Bridgecast/spikes/office-web/out/bridgecast-spike-test.pptx .`).
   Open it in PowerPoint for the web, then tell the agent. The agent continues with points 2 to 6
   (the Slide Show URL, arrow keys, video sound, 16:9 canvas, delay).
7. When you are done: close the tunnel (Ctrl+C) and, on the server, `./run.sh stop`.

### If the test deck does not open

The deck is written by hand from the OOXML spec (stdlib only) and was **not** opened in PowerPoint during
Phase A. If PowerPoint for the web rejects it or shows no animations or no video, make an equivalent one
in PowerPoint (a few click animations, one video with sound) and upload that: points 2 to 6 only need
such a file. Say so to the agent and the deck generator becomes a known gap in the report.

## Commands (the agent uses these; useful for you too)

```bash
node ctl.js status                       # url, title, content size, memory
node ctl.js open url=https://...         # navigate the page window
node ctl.js key key=Right count=3        # sendInputEvent (Right, Left, Home, End, Space, ...)
node ctl.js shot name=my-shot            # page screenshot -> out/my-shot.png
node ctl.js capture-start                # start tab capture (video + sound)
node ctl.js sound seconds=5              # sound level of the capture (dBFS)
node ctl.js frame name=captured          # one captured frame -> out/captured.png (what the output would show)
node ctl.js measure presses=24 resetEvery=12   # delay Next -> first changed frame
node ctl.js selftest                     # all of the above on the local test page, no Microsoft
node ctl.js mem                          # memory
```

## Graph (spike point 7): needs the Entra client ID

Not available yet in Phase A. When the app registration exists:

1. Entra admin center, App registrations, New registration. Supported account types: **Personal Microsoft
   accounts only**. Platform: "Mobile and desktop applications", redirect URI `http://localhost`.
   Authentication: allow public client flows. API permissions: Microsoft Graph, delegated,
   `Files.ReadWrite.AppFolder` (it lands in `OneDrive/Apps/<app name>`).
2. Start the harness with the client ID in the environment (it is an identifier, not a secret):
   ```bash
   BRIDGECAST_ENTRA_CLIENT_ID=<application (client) ID> ./run.sh app
   ```
3. `node ctl.js graph-login` opens the Microsoft consent in the harness window: you sign in and consent in the
   remote view. Then `graph-drive`, `graph-upload file=out/bridgecast-spike-test.pptx`, `graph-list`,
   `graph-download id=<id>`, `graph-delete id=<id>`, `graph-urls id=<id>` (candidate Slide Show / Edit URLs).

## Notes on how this machine differs from the owner's

- Session type: the harness runs on a virtual X11 display (Xvnc), not on a desktop session. Zorin / Wayland
  has to be checked on a real session in Phase B or later.
- Software rendering only (`--disable-gpu`, no GPU here), 2 CPUs: delay and frame rate numbers are
  worst-case, not what a laptop with a GPU would show.
- Electron version: `^45.2.3` like the app (installed 45.7.0, Chromium 156).
- Ubuntu 24.04 blocks the unprivileged user-namespace sandbox, so `setup.sh` makes this folder's
  `chrome-sandbox` setuid root (`sudo`). The sandbox stays on.
