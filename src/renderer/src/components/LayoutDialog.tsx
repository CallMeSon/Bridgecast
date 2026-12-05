import { useEffect, useId, useRef, useState } from 'react'
import { CircleAlert } from 'lucide-react'
import { Dialog, DialogContent, DialogTitle } from './ui/dialog'
import { Button } from './ui/button'
import { Input } from './ui/input'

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
 * the rest of its window is inert, focus stays inside (Tab wraps), Escape or a click outside
 * cancels, Enter on the name field confirms. The caller puts the focus back on the View button.
 */
export function LayoutDialog(p: Props): React.JSX.Element {
  const input = useRef<HTMLInputElement>(null)
  const cancel = useRef<HTMLButtonElement>(null)
  const id = useId()
  const [name, setName] = useState(p.initial ?? '')
  // The error text the operator has already reacted to by typing.
  const [typedAt, setTypedAt] = useState<string | undefined>()
  const error = p.error !== undefined && p.error !== typedAt ? p.error : undefined

  useEffect(() => {
    if (error) input.current?.focus()
  }, [error])

  const errorId = `${id}-error`
  return (
    // A layout name that was typed survives a stray click outside (Escape and Cancel still close).
    <Dialog
      open
      onOpenChange={(_, reason) => {
        if (reason === 'outside' && p.kind === 'name' && name !== (p.initial ?? '')) return
        p.onCancel()
      }}
    >
      <DialogContent
        className="add-web layout-dialog"
        data-testid="layout-dialog"
        initialFocus={() => {
          if (p.kind === 'name') {
            input.current?.select()
            return input.current
          }
          return cancel.current
        }}
        finalFocus={false}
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
            <DialogTitle className="pop-title">{p.title}</DialogTitle>
          </div>
          {p.message && <p className="layout-message">{p.message}</p>}
          {p.kind === 'name' && (
            <div className="field">
              <label htmlFor={`${id}-name`}>Layout name</label>
              <Input
                ref={input}
                id={`${id}-name`}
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
                  <CircleAlert size={16} />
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
      </DialogContent>
    </Dialog>
  )
}
