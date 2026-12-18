import { installTauriApi } from './tauri-api'

// Install the Tauri-backed `window.api` before Bridgecast's React renderer mounts.
installTauriApi()

// Default the operator window to the console (skipHome + skipTour) so the prototype
// opens straight into the show workspace.
if (!window.location.hash) {
  window.location.hash = '#/?skipHome=1&skipTour=1'
}

// Mount Bridgecast's unmodified React renderer (`App` or `OutputView`).
await import('../../../src/renderer/src/main.tsx')
