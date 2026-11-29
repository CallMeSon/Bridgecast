import { describe, expect, it } from 'vitest'
import { PANEL_COMPONENTS, TAB_COMPONENTS } from './panel-components'
import { PANELS } from './panels'

describe('panel components', () => {
  it('has one component for each panel id', () => {
    expect(Object.keys(PANEL_COMPONENTS).sort()).toEqual(PANELS.map((p) => p.id).sort())
  })

  it('has the locked tab the Program panel names', () => {
    expect(TAB_COMPONENTS.locked).toBeDefined()
  })
})
