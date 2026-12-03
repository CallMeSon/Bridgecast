import { useEffect, useId, useRef, useState } from 'react'
import { ArrowCounterClockwiseIcon, CheckIcon, LayoutIcon } from '@phosphor-icons/react'
import { PANELS, type PanelId } from '../dock/panels'
import { NEWER } from '../dock/saved-layouts'
import { listenOperatorWindows } from '../operator-windows'
import { onMenuKeyDown } from './menuNav'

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
  const root = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const pop = useRef<HTMLDivElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const id = useId()
  const shown = state !== 'closed'
  const active = p.layouts.items.find((l) => l.id === p.layouts.activeId)
  const saved = active?.kind === 'saved'
  const newer = p.layouts.readOnly ? NEWER : undefined

  // Focus goes into the menu on open (arrows work at once) and to Cancel on the question.
  useEffect(() => {
    if (state === 'menu') pop.current?.querySelector<HTMLElement>('[role^="menuitem"]')?.focus()
    if (state === 'confirm') cancel.current?.focus()
  }, [state])

  useEffect(() => {
    if (!shown) return
    const away = (e: PointerEvent): void => {
      if (!root.current?.contains(e.target as Node)) setState('closed')
    }
    // Keys from anywhere else (a pop-out) go to this menu, not to Next / Black; Escape closes it.
    const owns = (e: KeyboardEvent): void => {
      if (e.key === 'Tab' || root.current?.contains(e.target as Node)) return
      e.stopPropagation()
      if (e.key !== 'Escape') return
      e.preventDefault()
      setState('closed')
    }
    const offAway = listenOperatorWindows('pointerdown', away, true)
    const offKeys = listenOperatorWindows('keydown', owns, true)
    return () => {
      offAway()
      offKeys()
    }
  }, [shown])

  // A mouse click leaves no focus behind (the next Space is still Next); the keyboard gets the chip.
  const done = (e: React.MouseEvent): void => {
    setState('closed')
    if (e.detail === 0) trigger.current?.focus()
    else (e.currentTarget.ownerDocument.activeElement as HTMLElement | null)?.blur()
  }

  return (
    <div ref={root} className="view-menu">
      <button
        ref={trigger}
        type="button"
        className="output-chip view-chip"
        data-testid="view-chip"
        aria-label="View"
        title={`View: ${p.sourceName}`}
        aria-haspopup="menu"
        aria-expanded={shown}
        aria-controls={shown ? id : undefined}
        // A mouse press leaves no focus on the chip.
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => setState((s) => (s === 'closed' ? 'menu' : 'closed'))}
      >
        <LayoutIcon size={16} aria-hidden="true" />
      </button>
      {shown && (
        <div
          ref={pop}
          id={id}
          className="menu view-pop"
          role={state === 'menu' ? 'menu' : 'alertdialog'}
          aria-label={state === 'menu' ? 'View' : 'Reset layout'}
          data-no-shortcuts
          data-testid="view-menu"
          onKeyDown={(e) => {
            if (e.key === 'Escape') {
              e.preventDefault()
              e.stopPropagation()
              setState('closed')
              trigger.current?.focus()
              return
            }
            // Tab leaves: the menu closes and the focus moves on from the chip.
            if (e.key === 'Tab') {
              setState('closed')
              trigger.current?.focus()
              return
            }
            if (state === 'menu') onMenuKeyDown(e)
          }}
        >
          {state === 'menu' ? (
            <>
              <span className="menu-label" aria-hidden="true">
                Layouts
              </span>
              {p.layouts.items.map((l) => (
                <button
                  key={l.id}
                  type="button"
                  role="menuitemradio"
                  aria-checked={l.id === p.layouts.activeId}
                  data-layout={l.id}
                  onClick={(e) => {
                    p.onSwitch(l.id)
                    done(e)
                  }}
                >
                  <span className="chk">
                    {l.id === p.layouts.activeId && <CheckIcon size={14} aria-hidden="true" />}
                  </span>
                  <span>
                    {l.name}
                    {l.broken && ' (broken)'}
                    {l.id === p.layouts.activeId && p.layouts.modified && ' (modified)'}
                  </span>
                </button>
              ))}
              <hr />
              <button
                type="button"
                role="menuitem"
                disabled={p.layouts.readOnly}
                title={newer}
                onClick={(e) => {
                  p.onSaveAs()
                  done(e)
                }}
              >
                <span className="chk" />
                Save current layout as...
              </button>
              {(
                [
                  ['Save changes', !saved || !p.layouts.modified, p.onSaveChanges],
                  ['Rename...', !saved, p.onRename],
                  ['Delete...', !saved, () => p.onDelete(p.layouts.activeId)]
                ] as const
              ).map(([label, off, run]) => (
                <button
                  key={label}
                  type="button"
                  role="menuitem"
                  disabled={off || p.layouts.readOnly}
                  title={newer}
                  onClick={(e) => {
                    run()
                    done(e)
                  }}
                >
                  <span className="chk" />
                  {label}
                </button>
              ))}
              <hr />
              <span className="menu-label" aria-hidden="true">
                Panels
              </span>
              {PANELS.map(({ id: panel, title, locked }) => (
                <button
                  key={panel}
                  type="button"
                  role="menuitemcheckbox"
                  aria-checked={p.open.has(panel)}
                  aria-disabled={locked || undefined}
                  data-panel={panel}
                  onClick={(e) => {
                    if (locked) return
                    p.onChoosePanel(panel)
                    done(e)
                  }}
                >
                  <span className="chk">
                    {p.open.has(panel) && <CheckIcon size={14} aria-hidden="true" />}
                  </span>
                  {title}
                </button>
              ))}
              <hr />
              <button type="button" role="menuitem" onClick={() => setState('confirm')}>
                <span className="chk">
                  <ArrowCounterClockwiseIcon size={14} aria-hidden="true" />
                </span>
                Reset layout
              </button>
            </>
          ) : (
            <div className="view-confirm">
              <p>
                Reset the layout? Pop-out windows close and panels return to where this layout puts
                them.
              </p>
              <span className="actions">
                <button ref={cancel} type="button" className="btn" onClick={(e) => done(e)}>
                  Cancel
                </button>
                <button
                  type="button"
                  className="btn"
                  data-testid="view-reset-yes"
                  onClick={(e) => {
                    p.onReset()
                    done(e)
                  }}
                >
                  Reset
                </button>
              </span>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
