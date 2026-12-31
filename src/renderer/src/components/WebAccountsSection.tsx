import { useId, useRef, useState } from 'react'
import {
  DEFAULT_WEB_ACCOUNT_ID,
  MAX_WEB_ACCOUNTS,
  WEB_ACCOUNT_NAME_MAX,
  validateWebAccountName,
  type WebAccount
} from '../../../shared/settings'
import { errorMessage } from '../model'
import { AlertCircle, DotsVertical, Edit02, LogOut01, Plus, Trash01 } from './icons'
import { AskDialog } from './AskDialog'
import { Badge } from './ui-v2/base/badges/badges'
import { Button } from './ui-v2/base/buttons/button'
import { Dropdown } from './ui-v2/base/dropdown/dropdown'
import { RadioButton, RadioGroup } from './ui-v2/base/radio-buttons/radio-buttons'
import { Dialog, DialogContent, DialogTitle } from './ui-v2/bridgecast/dialog'
import { FieldInput } from './ui-v2/bridgecast/field-input'
import { DropdownDestructiveItem } from './ui-v2/dropdown-destructive-item'
import { Alert } from './ui-v2/patterns/alert'
import { SettingsRow } from './ui-v2/patterns/settings-row'

export interface WebAccountsSectionProps {
  accounts: readonly WebAccount[]
  activeId: string
  loading?: boolean
  onSelect(accountId: string): Promise<void>
  onAdd(name: string): Promise<WebAccount>
  onRename(accountId: string, name: string): Promise<void>
  onOpenLogin(accountId: string): Promise<void>
  onSignOut(accountId: string): Promise<void>
  onRemove(accountId: string): Promise<void>
}

type NameModal = { kind: 'add' } | { kind: 'rename'; account: WebAccount }
type ConfirmModal = { kind: 'logout' | 'remove'; account: WebAccount }

/**
 * Settings > Website accounts (Rust app on Windows): named WebView2 profiles so the operator logs
 * in once in Settings and every web page added afterwards reuses that account.
 */
export function WebAccountsSection({
  accounts,
  activeId,
  loading = false,
  onSelect,
  onAdd,
  onRename,
  onOpenLogin,
  onSignOut,
  onRemove
}: WebAccountsSectionProps): React.JSX.Element {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [nameModal, setNameModal] = useState<NameModal | null>(null)
  const [nameValue, setNameValue] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<ConfirmModal | null>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const nameErrorId = useId()

  const runAction = async (tag: string, fn: () => Promise<void>): Promise<boolean> => {
    setBusy(tag)
    setError(null)
    try {
      await fn()
      return true
    } catch (e) {
      setError(errorMessage(e))
      return false
    } finally {
      setBusy(null)
    }
  }

  const chooseActive = async (id: string): Promise<void> => {
    if (busy !== null || id === activeId) return
    await runAction(`select:${id}`, () => onSelect(id))
  }

  const openLogin = async (acc: WebAccount): Promise<void> => {
    if (busy !== null) return
    await runAction(`login:${acc.id}`, () => onOpenLogin(acc.id))
  }

  const openAdd = (): void => {
    if (busy !== null) return
    setError(null)
    setNameError(null)
    setNameValue('')
    setNameModal({ kind: 'add' })
  }

  const openRename = (acc: WebAccount): void => {
    if (busy !== null) return
    setError(null)
    setNameError(null)
    setNameValue(acc.name)
    setNameModal({ kind: 'rename', account: acc })
  }

  const submitName = async (): Promise<void> => {
    if (!nameModal || busy !== null) return
    const ignoreId = nameModal.kind === 'rename' ? nameModal.account.id : undefined
    const problem = validateWebAccountName(nameValue, accounts, ignoreId)
    if (problem) {
      setNameError(problem)
      nameInput.current?.focus()
      return
    }
    const trimmed = nameValue.trim()
    setBusy(nameModal.kind)
    setNameError(null)
    setError(null)
    try {
      if (nameModal.kind === 'add') {
        const created = await onAdd(trimmed)
        setNameModal(null)
        setBusy(`login:${created.id}`)
        try {
          await onOpenLogin(created.id)
        } catch (e) {
          setError(errorMessage(e))
        }
      } else {
        await onRename(nameModal.account.id, trimmed)
        setNameModal(null)
      }
    } catch (e) {
      setNameError(errorMessage(e))
      nameInput.current?.focus()
    } finally {
      setBusy(null)
    }
  }

  const runConfirm = async (): Promise<void> => {
    if (!confirm || busy !== null) return
    const target = confirm
    setBusy(`${target.kind}:${target.account.id}`)
    setError(null)
    try {
      if (target.kind === 'logout') await onSignOut(target.account.id)
      else await onRemove(target.account.id)
      setConfirm(null)
    } catch (e) {
      setConfirm(null)
      setError(errorMessage(e))
    } finally {
      setBusy(null)
    }
  }

  const busyStatus =
    busy?.startsWith('logout:')
      ? 'Logging out…'
      : busy?.startsWith('remove:')
        ? 'Removing account…'
        : null

  const atLimit = accounts.length >= MAX_WEB_ACCOUNTS
  const nameInitial = nameModal?.kind === 'rename' ? nameModal.account.name : ''
  const nameDirty = nameValue !== nameInitial

  return (
    <section
      className="flex flex-col gap-4"
      aria-labelledby="set-web-accounts"
      data-testid="settings-web-accounts"
    >
      <div className="flex flex-col gap-1">
        <h3 id="set-web-accounts" className="m-0 text-md font-semibold text-primary">
          Website accounts
        </h3>
        <p className="m-0 text-sm text-tertiary">
          Web pages you add open logged in with the account in use.
        </p>
      </div>

      {loading && accounts.length === 0 ? (
        <p className="m-0 text-sm text-tertiary" role="status" data-testid="web-accounts-loading">
          Loading accounts…
        </p>
      ) : accounts.length === 0 ? (
        <p className="m-0 text-sm text-tertiary" data-testid="web-accounts-empty">
          No website accounts yet.
        </p>
      ) : (
        <RadioGroup
          aria-labelledby="set-web-accounts"
          value={activeId}
          onChange={(v) => void chooseActive(v)}
          isDisabled={busy !== null}
          className="gap-3"
        >
          {accounts.map((acc) => {
            const isActive = acc.id === activeId
            const isDefault = acc.id === DEFAULT_WEB_ACCOUNT_ID
            const opening = busy === `login:${acc.id}`
            return (
              <SettingsRow
                key={acc.id}
                label={
                  <RadioButton
                    value={acc.id}
                    data-testid={`web-account-radio-${acc.id}`}
                    label={
                      <span className="inline-flex min-w-0 flex-wrap items-center gap-2">
                        <span className="truncate text-primary">{acc.name}</span>
                        {isActive && (
                          <Badge
                            type="pill-color"
                            size="sm"
                            color="brand"
                            data-testid="web-account-in-use"
                          >
                            In use
                          </Badge>
                        )}
                      </span>
                    }
                  />
                }
              >
                <Button
                  size="sm"
                  color="secondary"
                  isDisabled={busy !== null}
                  onPress={() => void openLogin(acc)}
                  data-testid={`web-account-login-${acc.id}`}
                >
                  {opening ? 'Opening…' : 'Log in…'}
                </Button>
                <Dropdown.Root>
                  <Button
                    size="sm"
                    color="tertiary"
                    iconLeading={DotsVertical}
                    aria-label={`More actions for ${acc.name}`}
                    isDisabled={busy !== null}
                    data-testid={`web-account-menu-${acc.id}`}
                  />
                  <Dropdown.Popover placement="bottom end">
                    <Dropdown.Menu aria-label={acc.name}>
                      <Dropdown.Item
                        id="rename"
                        icon={Edit02}
                        onAction={() => openRename(acc)}
                        data-testid={`web-account-rename-${acc.id}`}
                      >
                        Rename
                      </Dropdown.Item>
                      <Dropdown.Item
                        id="logout"
                        icon={LogOut01}
                        onAction={() => {
                          setError(null)
                          setConfirm({ kind: 'logout', account: acc })
                        }}
                        data-testid={`web-account-logout-${acc.id}`}
                      >
                        Log out
                      </Dropdown.Item>
                      <Dropdown.Separator />
                      <DropdownDestructiveItem
                        id="remove"
                        label="Remove"
                        icon={Trash01}
                        isDisabled={isDefault}
                        onAction={() => {
                          setError(null)
                          setConfirm({ kind: 'remove', account: acc })
                        }}
                        data-testid={`web-account-remove-${acc.id}`}
                      />
                    </Dropdown.Menu>
                  </Dropdown.Popover>
                </Dropdown.Root>
              </SettingsRow>
            )
          })}
        </RadioGroup>
      )}

      <div className="flex flex-wrap items-center gap-3">
        <Button
          size="sm"
          color="secondary"
          iconLeading={Plus}
          isDisabled={busy !== null || atLimit}
          onPress={openAdd}
          data-testid="web-account-add"
        >
          Add account
        </Button>
        {atLimit && (
          <span className="text-xs text-tertiary" role="status">
            Maximum of {MAX_WEB_ACCOUNTS} accounts.
          </span>
        )}
        {busyStatus && (
          <span className="text-sm text-tertiary" role="status" data-testid="web-accounts-busy">
            {busyStatus}
          </span>
        )}
      </div>

      {error && (
        <Alert
          role="alert"
          data-testid="web-accounts-error"
          icon={AlertCircle}
          title={error}
          onDismiss={() => setError(null)}
        />
      )}

      {nameModal && (
        <Dialog
          open
          onOpenChange={(_, reason) => {
            if (busy !== null) return
            if (reason === 'outside' && nameDirty) return
            setNameModal(null)
          }}
        >
          <DialogContent
            data-testid="web-account-name-dialog"
            initialFocus={() => {
              nameInput.current?.select()
              return nameInput.current
            }}
          >
            <form
              className="flex flex-col gap-4 p-6"
              noValidate
              onSubmit={(e) => {
                e.preventDefault()
                void submitName()
              }}
            >
              <DialogTitle>
                {nameModal.kind === 'add' ? 'Add account' : 'Rename account'}
              </DialogTitle>
              <div className="flex flex-col gap-1.5">
                <FieldInput
                  label="Name"
                  inputRef={nameInput}
                  value={nameValue}
                  maxLength={WEB_ACCOUNT_NAME_MAX}
                  autoComplete="off"
                  spellCheck={false}
                  isInvalid={nameError !== null}
                  isDisabled={busy !== null}
                  describedBy={nameError ? nameErrorId : undefined}
                  testId="web-account-name"
                  onChange={(v) => {
                    setNameValue(v)
                    setNameError(null)
                  }}
                />
                {nameError ? (
                  <p
                    id={nameErrorId}
                    className="m-0 flex items-start gap-1.5 text-sm text-error-primary"
                    role="alert"
                    data-testid="web-account-name-error"
                  >
                    <AlertCircle className="mt-0.5 size-4 flex-none" aria-hidden="true" />
                    {nameError}
                  </p>
                ) : (
                  <p className="m-0 text-sm text-tertiary">1 to 40 characters.</p>
                )}
              </div>
              <div className="flex justify-end gap-3">
                <Button
                  size="md"
                  color="secondary"
                  isDisabled={busy !== null}
                  onPress={() => setNameModal(null)}
                >
                  Cancel
                </Button>
                <Button size="md" color="primary" type="submit" isDisabled={busy !== null}>
                  {nameModal.kind === 'add'
                    ? busy === 'add'
                      ? 'Adding…'
                      : 'Add account'
                    : busy === 'rename'
                      ? 'Saving…'
                      : 'Save'}
                </Button>
              </div>
            </form>
          </DialogContent>
        </Dialog>
      )}

      {confirm && (
        <AskDialog
          open
          title={
            confirm.kind === 'logout'
              ? `Log out ${confirm.account.name}?`
              : `Remove ${confirm.account.name}?`
          }
          text={
            confirm.kind === 'logout'
              ? 'Its web pages reload.'
              : 'Its logins are deleted from this PC, and its web pages use Main account.'
          }
          confirm={confirm.kind === 'logout' ? 'Log out' : 'Remove'}
          confirmDisabled={busy !== null}
          testId={confirm.kind === 'logout' ? 'web-account-logout' : 'web-account-remove'}
          onCancel={() => busy === null && setConfirm(null)}
          onConfirm={() => void runConfirm()}
        />
      )}
    </section>
  )
}
