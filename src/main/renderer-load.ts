import type { BrowserWindow } from 'electron'
import { is } from '@electron-toolkit/utils'
import { appUrl } from './app-protocol'

/** Loads the renderer bundle into an app window: the dev server, else `app://`. */
export function loadRenderer(win: BrowserWindow, hash: string): Promise<void> {
  const dev = process.env['ELECTRON_RENDERER_URL']
  if (is.dev && dev) return win.loadURL(dev + (hash ? `#${hash}` : ''))
  return win.loadURL(appUrl('index.html', hash))
}
