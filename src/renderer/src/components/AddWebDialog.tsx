import { useId, useRef, useState } from 'react'
import { DEFAULT_WEB_ACCOUNT_ID, type WebAccount } from '../../../shared/settings'
import { DECK_NAME_MAX } from '../../../shared/types'
import { sanitizeWebUrl, webDomain } from '../../../shared/web'
import { errorMessage } from '../model'
import { AlertCircle } from './icons'
import { Button } from './ui-v2/base/buttons/button'
import { Label } from './ui-v2/base/input/label'
import { Dialog, DialogContent, DialogTitle } from './ui-v2/bridgecast/dialog'
import { FieldInput } from './ui-v2/bridgecast/field-input'
import { Alert } from './ui-v2/patterns/alert'
import { SelectField } from './ui-v2/patterns/select-field'

interface Props {
  /** Edit mode: changes the page of this web deck (no name field). */
  edit?: { deckName: string; url: string }
  /** Website accounts (Rust app on Windows). Shown only when there is more than one. */
  webAccounts?: {
    accounts: readonly WebAccount[]
    /** Pre-selected account id (the account in use for Add, or the deck's account for Edit). */
    initial: string
  }
  /** Adds or changes the page. Rejects with a user-facing message when main refuses. */
  onSubmit(url: string, name: string | undefined, profile?: string): Promise<void>
  /** Closes the dialog; `restoreFocus` is true when the keyboard closed it. */
  onClose(restoreFocus: boolean): void
}

/**
 * "Add web page" (URL and an optional name), also "Edit URL" of a web deck. A modal
 * dialog: focus stays inside (Tab wraps), Escape, a click outside or Cancel closes it, Enter submits.
 * `sanitizeWebUrl` shows its message under the field, and the http warning while
 * typing; main's refusal shows in an Alert. Focus goes back to the opener
 * (the caller's job, on `onClose(true)`).
 */
export function AddWebDialog({ edit, webAccounts, onSubmit, onClose }: Props): React.JSX.Element {
  const urlInput = useRef<HTMLInputElement>(null)
  const id = useId()
  const showAccount = Boolean(webAccounts && webAccounts.accounts.length > 1)
  const initialAccount = webAccounts?.initial ?? DEFAULT_WEB_ACCOUNT_ID
  const [url, setUrl] = useState(edit?.url ?? '')
  const [name, setName] = useState('')
  const [accountId, setAccountId] = useState(initialAccount)
  // URL validation refusal; typing clears it.
  const [error, setError] = useState<string | null>(null)
  // Backend refusal (e.g. changing account while on air).
  const [submitError, setSubmitError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)
  const checked = sanitizeWebUrl(url)
  const warning = 'warning' in checked ? checked.warning : undefined

  const submit = async (): Promise<void> => {
    if (busy) return
    const clean = sanitizeWebUrl(url)
    if ('error' in clean) {
      setError(clean.error)
      setSubmitError(null)
      urlInput.current?.focus()
      return
    }
    setBusy(true)
    setSubmitError(null)
    try {
      await onSubmit(
        clean.url,
        name.trim() === '' ? undefined : name.trim(),
        showAccount ? accountId : undefined
      )
      onClose(true)
    } catch (e) {
      setSubmitError(errorMessage(e))
      setBusy(false)
      urlInput.current?.focus()
    }
  }

  // A submit in flight cannot be cancelled: nothing closes the dialog until it answers.
  const close = (restoreFocus: boolean): void => {
    if (!busy) onClose(restoreFocus)
  }

  // An address, name or account that was changed survives a stray click outside (Escape and Cancel still close).
  const dirty =
    url !== (edit?.url ?? '') || name !== '' || (showAccount && accountId !== initialAccount)
  const errorId = `${id}-error`
  const hintId = `${id}-hint`
  const accountLabelId = `${id}-account`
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
                setSubmitError(null)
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
          {showAccount && webAccounts && (
            <div className="flex flex-col gap-1.5">
              <Label id={accountLabelId}>Account</Label>
              <SelectField
                aria-labelledby={accountLabelId}
                value={accountId}
                options={[
                  ...webAccounts.accounts.map((a) => ({ value: a.id, label: a.name })),
                  // A page of a removed first account: it has none until another is chosen.
                  ...(initialAccount === DEFAULT_WEB_ACCOUNT_ID &&
                  !webAccounts.accounts.some((a) => a.id === DEFAULT_WEB_ACCOUNT_ID)
                    ? [{ value: DEFAULT_WEB_ACCOUNT_ID, label: 'No account' }]
                    : [])
                ]}
                disabled={busy}
                data-testid="add-web-account"
                onValueChange={(v) => {
                  setAccountId(v)
                  setSubmitError(null)
                }}
              />
            </div>
          )}
          {submitError && (
            <Alert
              role="alert"
              data-testid="add-web-submit-error"
              icon={AlertCircle}
              title={submitError}
            />
          )}
          <div className="flex justify-end gap-3">
            <Button size="md" color="secondary" isDisabled={busy} onPress={() => close(true)}>
              Cancel
            </Button>
            <Button size="md" color="primary" type="submit" isDisabled={busy}>
              {edit ? (busy ? 'Saving…' : 'Save') : busy ? 'Adding…' : 'Add web page'}
            </Button>
          </div>
        </form>
      </DialogContent>
    </Dialog>
  )
}
