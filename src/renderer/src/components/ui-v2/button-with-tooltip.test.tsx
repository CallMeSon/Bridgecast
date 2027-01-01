import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it } from 'vitest'
import { ButtonWithTooltip } from './button-with-tooltip'

describe('ButtonWithTooltip', () => {
  it('puts aria-description on the rendered button', () => {
    const html = renderToStaticMarkup(
      <ButtonWithTooltip aria-label="Layout" aria-description="View: Default" />
    )
    expect(html).toMatch(/^<button[^>]*aria-description="View: Default"/)
  })
})
