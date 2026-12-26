// Electron's hidden View menu, for the console and its pop-outs: Ctrl+Shift+=, Ctrl+- and Ctrl+0,
// half a zoom level a step (factor 1.2^level, 25% to 500%), kept after a restart.
import { invoke } from '@tauri-apps/api/core'
import { listenOperatorWindows, operatorWindows } from '../../src/renderer/src/operator-windows'

const KEY = 'bridgecast.zoomLevel'
const MIN = Math.log(0.25) / Math.log(1.2)
const MAX = Math.log(5) / Math.log(1.2)

export function installZoom(): void {
  let level = Number(localStorage.getItem(KEY)) || 0
  const apply = (): void => {
    void invoke('ui_zoom', { factor: 1.2 ** level }).catch(console.error)
  }
  // Now for the console, and again for each pop-out the dock adds.
  operatorWindows.each(() => {
    if (level) apply()
  })
  listenOperatorWindows(
    'keydown',
    (e) => {
      if (!e.ctrlKey || e.altKey || e.metaKey) return
      // keyCode as Electron matches it: the layout's virtual key, and "Plus" means with Shift.
      if (e.keyCode === 187 && e.shiftKey) level = Math.min(MAX, level + 0.5)
      else if (e.keyCode === 189 && !e.shiftKey) level = Math.max(MIN, level - 0.5)
      else if (e.keyCode === 48 && !e.shiftKey) level = 0
      else return
      localStorage.setItem(KEY, String(level))
      apply()
    },
    true
  )
}
