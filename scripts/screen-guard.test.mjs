import { spawn } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import { startScreenGuard } from '../e2e/driver/screen-guard.mjs'

// A real visible window, far off every display, that can never take focus (WS_EX_NOACTIVATE |
// WS_EX_TOOLWINDOW, WS_POPUP | WS_VISIBLE). The guard is told that spot is a display.
const OFF_SCREEN_WINDOW = `
Add-Type -Name W -Namespace T -MemberDefinition '[System.Runtime.InteropServices.DllImport("user32.dll", CharSet=System.Runtime.InteropServices.CharSet.Unicode)] public static extern System.IntPtr CreateWindowExW(uint ex, string cls, string name, uint style, int x, int y, int w, int h, System.IntPtr parent, System.IntPtr menu, System.IntPtr inst, System.IntPtr param);'
[void][T.W]::CreateWindowExW(0x08000080, 'STATIC', 'guard-probe', [uint32]'0x90000000', -20000, -20000, 50, 50, 0, 0, 0, 0)
[Console]::Out.WriteLine('UP')
Start-Sleep -Seconds 60
`

const openWindow = () =>
  new Promise((resolve, reject) => {
    const child = spawn('powershell.exe', ['-NoProfile', '-Command', OFF_SCREEN_WINDOW], {
      windowsHide: true
    })
    const exited = new Promise((r) => child.once('exit', r))
    child.on('error', reject)
    child.stdout.on('data', (d) => String(d).includes('UP') && resolve({ child, exited }))
  })

const sleep = (ms) => new Promise((r) => setTimeout(r, ms))

describe.runIf(process.platform === 'win32')('quiet e2e screen guard', () => {
  it('kills a test process with a window on a display and reports it', async () => {
    const seen = []
    const guard = await startScreenGuard({
      displays: '-20100,-20100,400,400',
      onViolation: (v) => seen.push(v)
    })
    try {
      const { exited } = await openWindow()
      await exited
      await sleep(500)
      expect(seen).toHaveLength(1)
      expect(seen[0].title).toBe('guard-probe')
      expect(seen[0].rect).toEqual([-20000, -20000, 50, 50])
    } finally {
      guard.stop()
    }
  }, 60_000)

  it('leaves a window that is off the real displays alone', async () => {
    const seen = []
    const guard = await startScreenGuard({ onViolation: (v) => seen.push(v) })
    const { child } = await openWindow()
    try {
      await sleep(1500)
      expect(seen).toEqual([])
      expect(child.exitCode).toBeNull()
    } finally {
      child.kill()
      guard.stop()
    }
  }, 60_000)
})
