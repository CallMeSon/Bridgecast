import { useRef, useState } from 'react'
import { LayoutAlt01, RefreshCcw01 } from './icons'
import { PANELS, type PanelId } from '../dock/panels'
import { NEWER } from '../dock/saved-layouts'
import { Button } from './ui-v2/base/buttons/button'
import { MenuChoices, MenuItem, MenuList, MenuSeparator, MenuShell } from './ui-v2/bridgecast/menu'

export interface LayoutItem {
  id: string
  name: string
  kind: 'preset' | 'saved'
  broken: boolean
}

export interface ViewMenuProps {
  layouts: { items: LayoutItem[]; activeId: string; modified: boolean; readOnly: boolean }
  /** Choosing a layout (the caller asks about unsaved changes first). */
  onSwitch(id: string): void
  onSaveAs(): void
  onSaveChanges(): void
  onRename(): void
  /** A broken layout row also lands here: it can only be deleted. */
  onDelete(id: string): void
  /** Panels now on screen. */
  open: ReadonlySet<PanelId>
  /** Shows a panel: a closed one reopens at its default place, an open one comes to the front. */
  onChoosePanel(id: PanelId): void
  /** The layout the screen started from, with "(modified)" when it moved away (tooltip). */
  sourceName: string
  /** Puts the layout it started from back (after the confirm). */
  onReset(): void
}

/**
 * Header chip: the View menu. Layouts, Panels (a tick per open one) and Reset layout. While it is open it
 * owns the keyboard (`data-no-shortcuts`), so its keys never reach Next / Black; it never touches
 * the Program, HOLD, what is on air or sound.
 */
export function ViewMenu(p: ViewMenuProps): React.JSX.Element {
  const [state, setState] = useState<'closed' | 'menu' | 'confirm'>('closed')
  const trigger = useRef<HTMLButtonElement>(null)
  const shown = state !== 'closed'
  const active = p.layouts.items.find((l) => l.id === p.layouts.activeId)
  const saved = active?.kind === 'saved'
  const newer = p.layouts.readOnly ? NEWER : undefined

  const close = (): void => setState('closed')

  return (
    <>
      <button
        type="button"
        ref={trigger}
        className="output-chip view-chip rounded-md text-tertiary hover:bg-primary_hover hover:text-secondary"
        data-testid="view-chip"
        aria-label="View"
        aria-haspopup="menu"
        aria-expanded={shown}
        title={`View: ${p.sourceName}`}
        onClick={() => setState(shown ? 'closed' : 'menu')}
        onKeyDown={(e) => {
          if (e.key !== 'ArrowDown') return
          e.preventDefault()
          setState('menu')
        }}
      >
        <LayoutAlt01 size={16} aria-hidden="true" />
      </button>
      {shown && (
        <MenuShell
          anchorRef={trigger}
          onClose={close}
          question={
            state === 'confirm'
              ? { 'aria-label': 'Reset layout', 'data-testid': 'view-menu' }
              : undefined
          }
        >
          {state === 'menu' ? (
            <MenuList
              aria-label="View"
              data-testid="view-menu"
              onClose={() => setState((s) => (s === 'menu' ? 'closed' : s))}
            >
              <MenuChoices
                heading="Layouts"
                chosen={[p.layouts.activeId]}
                choices={p.layouts.items.map((l) => ({
                  value: l.id,
                  label:
                    l.name +
                    (l.broken ? ' (broken)' : '') +
                    (l.id === p.layouts.activeId && p.layouts.modified ? ' (modified)' : ''),
                  data: { 'data-layout': l.id }
                }))}
                onChoose={p.onSwitch}
              />
              <MenuSeparator />
              <MenuItem
                disabled={p.layouts.readOnly}
                title={newer}
                label="Save current layout as..."
                onAction={p.onSaveAs}
              />
              {(
                [
                  ['Save changes', !saved || !p.layouts.modified, p.onSaveChanges],
                  ['Rename...', !saved, p.onRename],
                  ['Delete...', !saved, () => p.onDelete(p.layouts.activeId)]
                ] as const
              ).map(([label, off, run]) => (
                <MenuItem
                  key={label}
                  disabled={off || p.layouts.readOnly}
                  title={newer}
                  label={label}
                  onAction={run}
                />
              ))}
              <MenuSeparator />
              <MenuChoices
                heading="Panels"
                mode="multiple"
                chosen={[...p.open]}
                choices={PANELS.map(({ id, title, locked }) => ({
                  value: id,
                  label: title,
                  disabled: locked,
                  data: { 'data-panel': id }
                }))}
                onChoose={(id) => p.onChoosePanel(id as PanelId)}
              />
              <MenuSeparator />
              <MenuItem
                icon={RefreshCcw01}
                keepOpen
                label="Reset layout"
                onAction={() => setState('confirm')}
              />
            </MenuList>
          ) : (
            <div className="view-confirm">
              <p>
                Reset the layout? Pop-out windows close and panels return to where this layout puts
                them.
              </p>
              <span className="actions">
                <Button autoFocus color="secondary" size="sm" onClick={close}>
                  Cancel
                </Button>
                <Button
                  color="secondary"
                  size="sm"
                  data-testid="view-reset-yes"
                  onClick={() => {
                    p.onReset()
                    close()
                  }}
                >
                  Reset
                </Button>
              </span>
            </div>
          )}
        </MenuShell>
      )}
    </>
  )
}
