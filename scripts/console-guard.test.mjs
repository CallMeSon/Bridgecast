// The console guard's allowlist is per suite: an entry for one e2e suite must not silence the
// same error in another, or a real renderer crash elsewhere would be hidden.
import { expect, it } from 'vitest'
import { allowedBy } from '../e2e/console-guard.mjs'

const allowlist = [
  {
    suites: ['smoke.mjs'],
    pattern:
      '^render-process-gone \\(crashed\\): app://bridgecast/index\\.html#/output exitCode \\d+$',
    reason: 'e2e/smoke.mjs crashes the HDMI renderer on purpose'
  }
]

it('an entry for smoke does not allow the same error in web', () => {
  const line = 'render-process-gone (crashed): app://bridgecast/index.html#/output exitCode 2'
  expect(allowedBy(line, 'smoke.mjs', allowlist)).toBeTruthy()
  expect(allowedBy(line, 'web.mjs', allowlist)).toBeFalsy()
})
