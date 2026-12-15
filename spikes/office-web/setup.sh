#!/usr/bin/env bash
# One-time setup of the spike (Ubuntu 24.04). Only touches this folder, plus apt packages.
#   - npm install (Electron + MSAL Node + ffmpeg-static stay in this folder)
#   - runs the two install scripts npm 11 no longer runs on its own
#   - makes Electron's chrome-sandbox root-owned and setuid (Ubuntu 24.04 blocks the
#     unprivileged user namespace sandbox, so Electron needs this to keep the sandbox ON)
set -euo pipefail
cd "$(dirname "$0")"
npm install --no-audit --no-fund
node node_modules/electron/install.js
node node_modules/ffmpeg-static/install.js
sudo chown root:root node_modules/electron/dist/chrome-sandbox
sudo chmod 4755 node_modules/electron/dist/chrome-sandbox
node make-media.js
python3 make-pptx.py
echo "setup done"
