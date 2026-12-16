import { describe, expect, it } from 'vitest'
import { isQuietMode, SHOW_WINDOWS_FLAG } from '../e2e/launch.mjs'

describe('e2e launch quiet mode defaults', () => {
  it('defaults to quiet mode when no override is given', () => {
    expect(isQuietMode(['node', 'e2e/smoke.mjs'], {})).toBe(true)
  })

  it('disables quiet mode when --show-windows is passed', () => {
    expect(isQuietMode(['node', 'e2e/smoke.mjs', SHOW_WINDOWS_FLAG], {})).toBe(false)
    expect(isQuietMode(['node', 'e2e/smoke.mjs', SHOW_WINDOWS_FLAG], { PPT_QUIET_E2E: '1' })).toBe(
      false
    )
  })

  it('disables quiet mode when PPT_QUIET_E2E=0 is set', () => {
    expect(isQuietMode(['node', 'e2e/smoke.mjs'], { PPT_QUIET_E2E: '0' })).toBe(false)
  })
})
