import * as React from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import { describe, expect, it, vi } from 'vitest'

function mockPrimitive(prefix: string): Record<string, React.FC<Record<string, unknown>>> {
  const part = (name: string): React.FC<Record<string, unknown>> => {
    const Comp: React.FC<Record<string, unknown>> = ({ children, ...props }) =>
      React.createElement(
        'div',
        { 'data-primitive': `${prefix}-${name}`, 'data-slot': props['data-slot'] },
        children as React.ReactNode
      )
    return Comp
  }
  return {
    Root: part('root'),
    Portal: part('portal'),
    Backdrop: part('backdrop'),
    Viewport: part('viewport'),
    Popup: part('popup'),
    Title: part('title'),
    Description: part('description')
  }
}

vi.mock('@base-ui/react/dialog', () => ({ Dialog: mockPrimitive('dialog') }))
vi.mock('@base-ui/react/alert-dialog', () => ({ AlertDialog: mockPrimitive('alert-dialog') }))
vi.mock('./portal', () => ({
  useCloseOnWindowLeave: () => {},
  usePortalContainer: () => null
}))

import { Dialog, DialogContent, DialogDescription, DialogTitle } from './dialog'

describe('Dialog', () => {
  it('renders DialogPrimitive parts when alert is omitted or false', () => {
    const html = renderToStaticMarkup(
      <Dialog open onOpenChange={() => {}}>
        <DialogContent>
          <DialogTitle>Settings</DialogTitle>
          <DialogDescription>Adjust preferences.</DialogDescription>
        </DialogContent>
      </Dialog>
    )
    for (const part of [
      'root',
      'portal',
      'backdrop',
      'viewport',
      'popup',
      'title',
      'description'
    ]) {
      expect(html).toContain(`data-primitive="dialog-${part}"`)
      expect(html).not.toContain(`data-primitive="alert-dialog-${part}"`)
    }
    expect(html).toContain('Settings')
    expect(html).toContain('Adjust preferences.')
  })

  it('renders AlertDialogPrimitive parts when alert is true', () => {
    const html = renderToStaticMarkup(
      <Dialog alert open onOpenChange={() => {}}>
        <DialogContent>
          <DialogTitle>Take event off air?</DialogTitle>
          <DialogDescription>The output goes to STANDBY.</DialogDescription>
        </DialogContent>
      </Dialog>
    )
    for (const part of [
      'root',
      'portal',
      'backdrop',
      'viewport',
      'popup',
      'title',
      'description'
    ]) {
      expect(html).toContain(`data-primitive="alert-dialog-${part}"`)
      expect(html).not.toContain(`data-primitive="dialog-${part}"`)
    }
    expect(html).toContain('Take event off air?')
    expect(html).toContain('The output goes to STANDBY.')
  })
})
