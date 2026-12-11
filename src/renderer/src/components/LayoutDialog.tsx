import { useEffect, useRef, useState } from 'react'
import { Button } from './ui-v2/base/buttons/button'
import { Input } from './ui-v2/base/input/input'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui-v2/bridgecast/dialog'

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

/** A small modal of the Layout dialog: a layout name, or a question. */
export function LayoutDialog(p: Props): React.JSX.Element {
  const field = useRef<HTMLDivElement>(null)
  const cancel = useRef<HTMLDivElement>(null)
  const [name, setName] = useState(p.initial ?? '')
  // The error text the operator has already reacted to by typing.
  const [typedAt, setTypedAt] = useState<string | undefined>()
  const error = p.error !== undefined && p.error !== typedAt ? p.error : undefined

  useEffect(() => {
    if (error) field.current?.querySelector('input')?.focus()
  }, [error])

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
        data-testid="layout-dialog"
        initialFocus={() => {
          if (p.kind !== 'name') return cancel.current?.querySelector('button')
          const input = field.current?.querySelector('input')
          input?.select()
          return input
        }}
      >
        <form
          className="flex flex-col gap-4 p-6"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            setTypedAt(undefined)
            if (p.kind === 'name') p.onConfirm(name)
          }}
        >
          <DialogTitle>{p.title}</DialogTitle>
          {p.message && <DialogDescription>{p.message}</DialogDescription>}
          {p.kind === 'name' && (
            <div ref={field}>
              <Input
                label="Layout name"
                size="sm"
                value={name}
                autoComplete="off"
                spellCheck="false"
                isInvalid={error !== undefined}
                hint={
                  error ? (
                    <span role="alert" data-testid="layout-error">
                      {error}
                    </span>
                  ) : (
                    '1 to 40 characters.'
                  )
                }
                data-testid="layout-name"
                onChange={(v) => {
                  setName(v)
                  setTypedAt(p.error)
                }}
              />
            </div>
          )}
          <div className="flex justify-end gap-3">
            <div ref={cancel}>
              <Button color="secondary" size="sm" onPress={p.onCancel}>
                Cancel
              </Button>
            </div>
            {p.extraLabel && (
              <Button color="secondary" size="sm" onPress={() => p.onExtra?.()}>
                {p.extraLabel}
              </Button>
            )}
            <Button
              type={p.kind === 'name' ? 'submit' : 'button'}
              color="primary"
              size="sm"
              onPress={p.kind === 'name' ? undefined : () => p.onConfirm()}
            >
              {p.confirmLabel}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
