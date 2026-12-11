import { useId, useRef, useState } from 'react'
import { DECK_NAME_MAX } from '../../../shared/types'
import { sanitizeWebUrl, webDomain } from '../../../shared/web'
import { errorMessage } from '../model'
import { AlertCircle } from './icons'
import { Button } from './ui-v2/base/buttons/button'
import { Dialog, DialogContent, DialogTitle } from './ui-v2/bridgecast/dialog'
import { FieldInput } from './ui-v2/bridgecast/field-input'

interface Props {
  /** Edit mode: changes the page of this web deck (no name field). */
  edit?: { deckName: string; url: string }
  /** Adds or changes the page. Rejects with a user-facing message when main refuses. */
  onSubmit(url: string, name: string | undefined): Promise<void>
  /** Closes the dialog; `restoreFocus` is true when the keyboard closed it. */
  onClose(restoreFocus: boolean): void
}

/**
 * "Add web page" (URL and an optional name), also "Edit URL" of a web deck. A modal
 * dialog: focus stays inside (Tab wraps), Escape, a click outside or Cancel closes it, Enter submits.
 * `sanitizeWebUrl` shows its message under the field, and the http warning while
 * typing; main's refusal shows in the same place. Focus goes back to the opener
 * (the caller's job, on `onClose(true)`).
 */
export function AddWebDialog({ edit, onSubmit, onClose }: Props): React.JSX.Element {
  const urlInput = useRef<HTMLInputElement>(null)
  const id = useId()
  const [url, setUrl] = useState(edit?.url ?? '')
  const [name, setName] = useState('')
  // The refusal of the last submit (ours or main's); typing clears it.
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const checked = sanitizeWebUrl(url)
  const warning = 'warning' in checked ? checked.warning : undefined

  const submit = async (): Promise<void> => {
    if (busy) return
    const clean = sanitizeWebUrl(url)
    if ('error' in clean) {
      setError(clean.error)
      urlInput.current?.focus()
      return
    }
    setBusy(true)
    try {
      await onSubmit(clean.url, name.trim() === '' ? undefined : name.trim())
      onClose(true)
    } catch (e) {
      setError(errorMessage(e))
      setBusy(false)
      urlInput.current?.focus()
    }
  }

  // A submit in flight cannot be cancelled: nothing closes the dialog until it answers.
  const close = (restoreFocus: boolean): void => {
    if (!busy) onClose(restoreFocus)
  }

  // An address or name that was changed survives a stray click outside (Escape and Cancel still close).
  const dirty = url !== (edit?.url ?? '') || name !== ''
  const errorId = `${id}-error`
  const hintId = `${id}-hint`
  return (
    <Dialog
      open
      onOpenChange={(_, reason) => {
        if (reason === 'outside' && dirty) return
        if (reason === 'window') onClose(false)
        else close(reason !== 'other')
      }}
    >
      <DialogContent
        data-testid="add-web-dialog"
        initialFocus={() => {
          urlInput.current?.select()
          return urlInput.current
        }}
        finalFocus={false}
      >
        <form
          className="flex flex-col gap-4 overflow-y-auto p-6"
          noValidate
          onSubmit={(e) => {
            e.preventDefault()
            void submit()
          }}
        >
          <DialogTitle>{edit ? 'Edit URL' : 'Add web page'}</DialogTitle>
          {edit && (
            <p className="m-0 truncate text-sm text-tertiary" title={edit.deckName}>
              {edit.deckName}
            </p>
          )}
          <div className="flex flex-col gap-1.5">
            <FieldInput
              label="Web address"
              inputRef={urlInput}
              inputMode="url"
              placeholder="https://www.canva.com/design/…"
              value={url}
              spellCheck={false}
              autoComplete="off"
              isInvalid={error !== null}
              describedBy={error ? errorId : warning ? hintId : undefined}
              testId="add-web-url"
              onChange={(v) => {
                setUrl(v)
                setError(null)
              }}
            />
            {error ? (
              <p
                id={errorId}
                className="m-0 flex items-start gap-1.5 text-sm text-error-primary"
                role="alert"
                data-testid="add-web-error"
              >
                <AlertCircle className="mt-0.5 size-4 flex-none" aria-hidden="true" />
                {error}
              </p>
            ) : warning ? (
              <p
                id={hintId}
                className="m-0 flex items-start gap-1.5 text-sm text-warning-primary"
                data-testid="add-web-warning"
              >
                <AlertCircle className="mt-0.5 size-4 flex-none" aria-hidden="true" />
                {warning}
              </p>
            ) : (
              <p className="m-0 text-sm text-tertiary">
                {'url' in checked && url.trim() !== ''
                  ? `Opens ${webDomain(checked.url)}.`
                  : 'Paste the page address. https:// is added when missing.'}
              </p>
            )}
          </div>
          {!edit && (
            <FieldInput
              label="Name (optional)"
              maxLength={DECK_NAME_MAX}
              placeholder="Defaults to the page title"
              value={name}
              autoComplete="off"
              testId="add-web-name"
              onChange={setName}
            />
          )}
          <div className="flex justify-end gap-3">
            <Button size="md" color="secondary" onPress={() => close(true)}>
              Cancel
            </Button>
            <Button size="md" color="primary" type="submit" isDisabled={busy}>
              {edit ? 'Save' : 'Add web page'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
