// E2E of the audio mixer. Task 8 skeleton: the Program zone meter; Task 10 completes it.
// Run: node e2e/mixer.mjs
import { _electron as electron } from 'playwright'
import * as fs from 'node:fs'
import * as os from 'node:os'
import * as path from 'node:path'
import { fileURLToPath } from 'node:url'
import { linuxArgs } from './launch-args.mjs'

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')

function check(cond, msg) {
  if (!cond) throw new Error(`ASSERT: ${msg}`)
  console.log(`ok - ${msg}`)
}

const app = await electron.launch({
  args: [...linuxArgs, root],
  cwd: root,
  env: {
    ...process.env,
    PPT_SHARE_USER_DATA: fs.mkdtempSync(path.join(os.tmpdir(), 'ppt-share-e2e-mixer-')),
    PPT_SKIP_HOME: '1',
    PPT_SKIP_TOUR: '1',
    PPT_ENGINE_FAKE: '1',
    ELECTRON_RENDERER_URL: ''
  }
})
try {
  const win = await app.firstWindow()
  await win.waitForSelector('.app')
  // The Audio tab arrives in Task 10; until then this probe fails by design.
  await win.getByRole('tab', { name: 'Audio' }).click({ timeout: 5000 })
  const meter = win.getByTestId('zone-meter').first()
  await meter.waitFor({ timeout: 5000 })
  check((await meter.getAttribute('data-zone')) === 'noise', 'idle meter is in the noise zone')
  check(((await meter.innerText()) || '').includes('No sound'), 'idle meter says "No sound"')
  console.log('PASS')
} finally {
  await app.close()
}
