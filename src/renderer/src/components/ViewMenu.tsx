import { useEffect, useRef, useState } from 'react'
import { LayoutAlt01, RefreshCcw01 } from './icons'
import { PANELS, type PanelId } from '../dock/panels'
import { NEWER } from '../dock/saved-layouts'
import { Button } from './ui/button'
import {
  DropdownMenu,
  DropdownMenuCheckboxItem,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuRadioGroup,
  DropdownMenuRadioItem,
  DropdownMenuSeparator,
  DropdownMenuTrigger
} from './ui/dropdown-menu'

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
  const cancel = useRef<HTMLButtonElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const shown = state !== 'closed'
  const active = p.layouts.items.find((l) => l.id === p.layouts.activeId)
  const saved = active?.kind === 'saved'
  const newer = p.layouts.readOnly ? NEWER : undefined

  // Focus goes to Cancel on the question (the menu focuses its own first item).
  useEffect(() => {
    if (state === 'confirm') cancel.current?.focus()
  }, [state])

  const close = (): void => setState('closed')

  return (
    <DropdownMenu open={shown} onOpenChange={(o) => setState(o ? 'menu' : 'closed')}>
      <DropdownMenuTrigger
        ref={trigger}
        className="output-chip view-chip rounded-md text-tertiary hover:bg-primary_hover hover:text-secondary"
        data-testid="view-chip"
        aria-label="View"
        title={`View: ${p.sourceName}`}
      >
        <LayoutAlt01 size={16} aria-hidden="true" />
      </DropdownMenuTrigger>
      {shown && (
        <DropdownMenuContent
          role={state === 'menu' ? 'menu' : 'alertdialog'}
          aria-label={state === 'menu' ? 'View' : 'Reset layout'}
          data-testid="view-menu"
          // On the question Tab leaves: the menu closes and the focus moves on from the chip.
          onKeyDown={(e) => {
            if (e.key !== 'Tab' || state !== 'confirm') return
            setState('closed')
            trigger.current?.focus()
          }}
        >
          {state === 'menu' ? (
            <>
              <DropdownMenuLabel aria-hidden="true">Layouts</DropdownMenuLabel>
              <DropdownMenuRadioGroup value={p.layouts.activeId}>
                {p.layouts.items.map((l) => (
                  <DropdownMenuRadioItem
                    key={l.id}
                    value={l.id}
                    data-layout={l.id}
                    closeOnClick
                    onClick={() => p.onSwitch(l.id)}
                  >
                    <span>
                      {l.name}
                      {l.broken && ' (broken)'}
                      {l.id === p.layouts.activeId && p.layouts.modified && ' (modified)'}
                    </span>
                  </DropdownMenuRadioItem>
                ))}
              </DropdownMenuRadioGroup>
              <DropdownMenuSeparator />
              <DropdownMenuItem
                icon={null}
                disabled={p.layouts.readOnly}
                title={newer}
                onClick={p.onSaveAs}
              >
                Save current layout as...
              </DropdownMenuItem>
              {(
                [
                  ['Save changes', !saved || !p.layouts.modified, p.onSaveChanges],
                  ['Rename...', !saved, p.onRename],
                  ['Delete...', !saved, () => p.onDelete(p.layouts.activeId)]
                ] as const
              ).map(([label, off, run]) => (
                <DropdownMenuItem
                  key={label}
                  icon={null}
                  disabled={off || p.layouts.readOnly}
                  title={newer}
                  onClick={run}
                >
                  {label}
                </DropdownMenuItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuLabel aria-hidden="true">Panels</DropdownMenuLabel>
              {PANELS.map(({ id: panel, title, locked }) => (
                <DropdownMenuCheckboxItem
                  key={panel}
                  checked={p.open.has(panel)}
                  disabled={locked}
                  closeOnClick
                  data-panel={panel}
                  onClick={() => p.onChoosePanel(panel)}
                >
                  {title}
                </DropdownMenuCheckboxItem>
              ))}
              <DropdownMenuSeparator />
              <DropdownMenuItem
                icon={<RefreshCcw01 size={14} aria-hidden="true" />}
                closeOnClick={false}
                onClick={() => setState('confirm')}
              >
                Reset layout
              </DropdownMenuItem>
            </>
          ) : (
            <div className="view-confirm">
              <p>
                Reset the layout? Pop-out windows close and panels return to where this layout puts
                them.
              </p>
              <span className="actions">
                <Button ref={cancel} variant="outline" onClick={close}>
                  Cancel
                </Button>
                <Button
                  variant="outline"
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
        </DropdownMenuContent>
      )}
    </DropdownMenu>
  )
}
