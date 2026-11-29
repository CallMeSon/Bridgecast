/* eslint-disable @typescript-eslint/no-require-imports */
// Electron script for app-scheme.mjs: writes preferences the way an older build did, into the
// file:// localStorage of PPT_SHARE_USER_DATA, so the one-time copy to app:// has work to do.
const { app, BrowserWindow, session } = require('electron')
const path = require('node:path')

app.setPath('userData', process.env.PPT_SHARE_USER_DATA)

app.whenReady().then(async () => {
  const win = new BrowserWindow({ show: false })
  await win.loadFile(path.join(__dirname, '../../out/renderer/popout.html'))
  await win.webContents.executeJavaScript(`
    localStorage.setItem('theme', 'light')
    localStorage.setItem('app-tour', 'done')
    localStorage.setItem('home-guide', 'hidden')
  `)
  session.defaultSession.flushStorageData()
  app.quit()
})
