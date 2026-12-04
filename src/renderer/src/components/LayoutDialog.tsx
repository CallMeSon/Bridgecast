import { useEffect, useId, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { WarningCircleIcon, XIcon } from '@phosphor-icons/react'
import { trapTab, useAnchorBody, useDialogWindow } from './useAnchorBody'
import { Button } from './ui/button'

interface Props {
  /** `name`: asks for a layout name. `confirm`: a question with up to three answers. */
  kind: 'name' | 'confirm'
  title: string
  message?: string
  /** The name field starts with this (Rename). */
  initial?: string
  confirmLabel: string
  /** A second answer between Cancel and the main one ("Discard"). */
  extraLabel?: string
  /** Why the last name was refused; typing clears it. */
  error?: string
  onConfirm(name?: string): void
  onExtra?(): void
  onCancel(): void
}

/**
 * A small modal for the View menu: a layout name, or a question. Same pattern as AddWebDialog:
 * the rest of its window is inert, focus stays inside (Tab wraps), Escape cancels, Enter on the
 * name field confirms. The caller puts the focus back on the View button.
 */
export function LayoutDialog(p: Props): React.JSX.Element {
  const box = useRef<HTMLDivElement>(null)
  const input = useRef<HTMLInputElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const [anchor, body] = useAnchorBody()
  const id = useId()
  const [name, setName] = useState(p.initial ?? '')
  // The error text the operator has already reacted to by typing.
  const [typedAt, setTypedAt] = useState<string | undefined>()
  const error = p.error !== undefined && p.error !== typedAt ? p.error : undefined

  useDialogWindow(body, box, p.onCancel)

  useEffect(() => {
    if (!body) return
    if (p.kind === 'name') {
      input.current?.focus()
      input.current?.select()
    } else cancel.current?.focus()
    // Once, when the dialog is in its window.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [body])
  useEffect(() => {
    if (error) input.current?.focus()
  }, [error])

  const onKeyDown = (e: React.KeyboardEvent): void => {
    if (e.key === 'Escape') {
      e.preventDefault()
      e.stopPropagation()
      p.onCancel()
      return
    }
    trapTab(e, box)
  }

  const errorId = `${id}-error`
  return (
    <>
      <span ref={anchor} hidden />
      {body &&
        createPortal(
          <div
            className="modal-scrim"
            onClick={(e) => {
              if (e.target === e.currentTarget) p.onCancel()
            }}
          >
            <div
              ref={box}
              className="popover modal add-web layout-dialog"
              role="dialog"
              aria-modal="true"
              tabIndex={-1}
              aria-labelledby={`${id}-title`}
              data-no-shortcuts
              data-testid="layout-dialog"
              onKeyDown={onKeyDown}
            >
              <form
                className="pop-section"
                noValidate
                onSubmit={(e) => {
                  e.preventDefault()
                  setTypedAt(undefined)
                  if (p.kind === 'name') p.onConfirm(name)
                }}
              >
                <div className="pop-head">
                  <h2 className="pop-title" id={`${id}-title`}>
                    {p.title}
                  </h2>
                  <Button variant="outline" size="sm" onClick={p.onCancel}>
                    <XIcon size={14} />
                    Close
                  </Button>
                </div>
                {p.message && <p className="layout-message">{p.message}</p>}
                {p.kind === 'name' && (
                  <div className="field">
                    <label htmlFor={`${id}-name`}>Layout name</label>
                    <input
                      ref={input}
                      id={`${id}-name`}
                      className="text-input"
                      type="text"
                      value={name}
                      autoComplete="off"
                      spellCheck={false}
                      aria-invalid={error !== undefined}
                      aria-describedby={error ? errorId : undefined}
                      data-testid="layout-name"
                      onChange={(e) => {
                        setName(e.target.value)
                        setTypedAt(p.error)
                      }}
                    />
                    {error ? (
                      <p id={errorId} className="pop-error" role="alert" data-testid="layout-error">
                        <WarningCircleIcon size={16} />
                        {error}
                      </p>
                    ) : (
                      <p className="hint">1 to 40 characters.</p>
                    )}
                  </div>
                )}
                <div className="modal-actions">
                  <Button ref={cancel} variant="outline" onClick={p.onCancel}>
                    Cancel
                  </Button>
                  {p.extraLabel && (
                    <Button variant="outline" onClick={() => p.onExtra?.()}>
                      {p.extraLabel}
                    </Button>
                  )}
                  <Button
                    type={p.kind === 'name' ? 'submit' : 'button'}
                    variant="default"
                    onClick={p.kind === 'name' ? undefined : () => p.onConfirm()}
                  >
                    {p.confirmLabel}
                  </Button>
                </div>
              </form>
            </div>
          </div>,
          body
        )}
    </>
  )
}
