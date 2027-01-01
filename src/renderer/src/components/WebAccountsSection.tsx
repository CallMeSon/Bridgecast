import { useCallback, useId, useRef, useState } from 'react'
import {
  DEFAULT_WEB_ACCOUNT_ID,
  MAX_WEB_ACCOUNTS,
  WEB_ACCOUNT_NAME_MAX,
  validateWebAccountName,
  type WebAccount
} from '../../../shared/settings'
import { errorMessage } from '../model'
import {
  AlertCircle,
  ChevronDown,
  DotsVertical,
  LinkExternal01,
  LogOut01,
  Pencil01,
  Plus,
  Trash01
} from './icons'
import { AskDialog } from './AskDialog'
import { Avatar } from './ui-v2/base/avatar/avatar'
import { Button } from './ui-v2/base/buttons/button'
import { Dropdown } from './ui-v2/base/dropdown/dropdown'
import { Dialog, DialogContent, DialogTitle } from './ui-v2/bridgecast/dialog'
import { FieldInput } from './ui-v2/bridgecast/field-input'
import { DropdownDestructiveItem } from './ui-v2/dropdown-destructive-item'
import { Alert } from './ui-v2/patterns/alert'
import { WebLoginDialog } from './WebLoginDialog'

export interface WebAccountsSectionProps {
  accounts: readonly WebAccount[]
  activeId: string
  onSelect(accountId: string): Promise<void>
  onRename(accountId: string, name: string): Promise<void>
  /** With no id: the login of a new account. */
  onOpenLogin(accountId?: string): Promise<void>
  onCloseLogin(): void
  onLoginEnded(cb: (finished: boolean) => void): () => void
  isUsed(accountId: string): Promise<boolean>
  onSignOut(accountId: string): Promise<void>
  onRemove(accountId: string): Promise<void>
}

type ConfirmModal =
  | { kind: 'logout'; account: WebAccount }
  | { kind: 'remove'; account: WebAccount; used: boolean }

/** The first letter of the first and of the last word: "Account 1" gives "A1". */
function initials(name: string): string {
  const words = name.split(/\s+/).filter(Boolean)
  const ends = words.length > 1 ? [words[0], words[words.length - 1]] : words
  return ends.map((w) => [...w][0].toUpperCase()).join('')
}

/** The second sentence of the Remove question, for an account whose web pages stay. */
function afterRemoval(accounts: readonly WebAccount[], removed: string): string {
  const first =
    removed === DEFAULT_WEB_ACCOUNT_ID
      ? undefined
      : accounts.find((a) => a.id === DEFAULT_WEB_ACCOUNT_ID)
  return first
    ? ` Its web pages open with ${first.name}.`
    : ' Its web pages open without an account.'
}

/**
 * Settings > Website accounts (Rust app on Windows), the control of its one row: named WebView2
 * profiles so the operator logs in once in Settings and every web page added afterwards reuses
 * that account.
 */
export function WebAccountsSection({
  accounts,
  activeId,
  onSelect,
  onRename,
  onOpenLogin,
  onCloseLogin,
  onLoginEnded,
  isUsed,
  onSignOut,
  onRemove
}: WebAccountsSectionProps): React.JSX.Element {
  const [busy, setBusy] = useState<string | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [login, setLogin] = useState(false)
  const [renaming, setRenaming] = useState<WebAccount | null>(null)
  const [nameValue, setNameValue] = useState('')
  const [nameError, setNameError] = useState<string | null>(null)
  const [confirm, setConfirm] = useState<ConfirmModal | null>(null)
  const nameInput = useRef<HTMLInputElement>(null)
  const control = useRef<HTMLDivElement>(null)
  const nameErrorId = useId()
  const limitId = useId()
  const openNewLogin = useCallback(() => onOpenLogin(), [onOpenLogin])
  const closeLoginDialog = useCallback(() => setLogin(false), [])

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

  const openRename = (acc: WebAccount): void => {
    setError(null)
    setNameError(null)
    setNameValue(acc.name)
    setRenaming(acc)
  }

  const submitName = async (): Promise<void> => {
    if (!renaming || busy !== null) return
    const problem = validateWebAccountName(nameValue, accounts, renaming.id)
    if (problem) {
      setNameError(problem)
      nameInput.current?.focus()
      return
    }
    setBusy('rename')
    setNameError(null)
    setError(null)
    try {
      await onRename(renaming.id, nameValue.trim())
      setRenaming(null)
    } catch (e) {
      setNameError(errorMessage(e))
      nameInput.current?.focus()
    } finally {
      setBusy(null)
    }
  }

  const askRemove = async (acc: WebAccount): Promise<void> => {
    await runAction(`ask:${acc.id}`, async () => {
      setConfirm({ kind: 'remove', account: acc, used: await isUsed(acc.id) })
    })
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
  const active = accounts.find((a) => a.id === activeId) ?? accounts[0]
  // The switcher, or "Log in" when there is no account: where the focus goes after a login.
  const mainButton = (): HTMLButtonElement | null =>
    control.current?.querySelector('button') ?? null

  return (
    <div className="flex flex-col items-end gap-2">
      <div ref={control} className="flex items-center gap-2">
        {!active ? (
          <Button size="sm" onPress={() => setLogin(true)} data-testid="web-account-login">
            Log in
          </Button>
        ) : (
          <>
            <Dropdown.Root>
              <Dropdown.Trigger
                aria-label={`Account: ${active.name}`}
                isDisabled={busy !== null}
                data-testid="web-account-switcher"
                className="group flex h-11 w-50 cursor-pointer items-center gap-2 rounded-lg bg-primary pr-3.5 pl-1.5 ring-1 ring-secondary ring-inset hover:bg-primary_hover disabled:cursor-not-allowed disabled:opacity-50 aria-expanded:[outline:1.5px_solid_var(--color-focus-ring)] aria-expanded:-outline-offset-[1.5px]"
              >
                <Avatar
                  size="sm"
                  initials={initials(active.name)}
                  border
                  status={active.loggedIn ? 'online' : undefined}
                />
                <span
                  className="min-w-0 flex-1 truncate text-left text-sm font-semibold text-secondary group-hover:text-secondary_hover"
                  title={active.name}
                >
                  {active.name}
                </span>
                <ChevronDown aria-hidden="true" className="size-4 shrink-0 text-fg-quaternary" />
              </Dropdown.Trigger>
              <Dropdown.Popover
                placement="bottom end"
                offset={4}
                className="flex w-60 flex-col overflow-hidden"
              >
                <Dropdown.Menu
                  aria-label="Accounts"
                  aria-describedby={atLimit ? limitId : undefined}
                  className="flex h-auto min-h-0 flex-col overflow-hidden"
                >
                  <Dropdown.Section
                    className="min-h-0 overflow-y-auto"
                    selectionMode="single"
                    disallowEmptySelection
                    selectedKeys={[active.id]}
                    onSelectionChange={(keys) => {
                      const id = String([...keys][0])
                      if (id !== active.id) void runAction(`select:${id}`, () => onSelect(id))
                    }}
                  >
                    {/* `block min-h-0 border-0`: app.css styles every `header` element. */}
                    <Dropdown.SectionHeader className="sticky top-0 z-10 block min-h-0 border-0 bg-primary px-4 pt-1.5 pb-0.5 text-xs font-semibold text-tertiary">
                      Switch account
                    </Dropdown.SectionHeader>
                    {accounts.map((a) => (
                      <Dropdown.Item
                        key={a.id}
                        id={a.id}
                        textValue={a.name}
                        initials={[...a.name][0].toUpperCase()}
                        selectionIndicator="radio"
                        // Without it React Aria keeps a menu of choices open on Space.
                        shouldCloseOnSelect
                      >
                        {a.name}
                      </Dropdown.Item>
                    ))}
                  </Dropdown.Section>
                  <Dropdown.Separator />
                  <Dropdown.Item
                    id="add-account"
                    icon={Plus}
                    isDisabled={atLimit}
                    onAction={() => setLogin(true)}
                    data-testid="web-account-add"
                  >
                    Add account
                  </Dropdown.Item>
                </Dropdown.Menu>
                {atLimit && (
                  <p id={limitId} className="m-0 px-4 pt-0.5 pb-2 text-xs text-tertiary">
                    {MAX_WEB_ACCOUNTS} accounts is the most. Remove one to add another.
                  </p>
                )}
              </Dropdown.Popover>
            </Dropdown.Root>
            <Dropdown.Root>
              <Button
                size="sm"
                color="tertiary"
                iconLeading={DotsVertical}
                aria-label={`More actions for ${active.name}`}
                isDisabled={busy !== null}
                className="*:data-icon:text-fg-tertiary hover:bg-secondary_hover hover:*:data-icon:text-fg-secondary aria-expanded:bg-secondary_hover aria-expanded:*:data-icon:text-fg-secondary"
                data-testid="web-account-menu"
              />
              <Dropdown.Popover placement="bottom end" offset={4} className="w-50">
                <Dropdown.Menu aria-label={active.name}>
                  <Dropdown.Item
                    id="browser"
                    icon={LinkExternal01}
                    onAction={() =>
                      void runAction(`login:${active.id}`, () => onOpenLogin(active.id))
                    }
                    data-testid="web-account-browser"
                  >
                    Open browser
                  </Dropdown.Item>
                  <Dropdown.Item
                    id="rename"
                    icon={Pencil01}
                    onAction={() => openRename(active)}
                    data-testid="web-account-rename"
                  >
                    Rename
                  </Dropdown.Item>
                  <Dropdown.Item
                    id="logout"
                    icon={LogOut01}
                    isDisabled={!active.loggedIn}
                    onAction={() => {
                      setError(null)
                      setConfirm({ kind: 'logout', account: active })
                    }}
                    data-testid="web-account-logout"
                  >
                    Log out
                  </Dropdown.Item>
                  <Dropdown.Separator />
                  <DropdownDestructiveItem
                    id="remove"
                    label="Remove"
                    icon={Trash01}
                    className="data-focused:*:bg-error-primary"
                    onAction={() => void askRemove(active)}
                    data-testid="web-account-remove"
                  />
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown.Root>
          </>
        )}
      </div>

      {busyStatus && (
        <span className="text-sm text-tertiary" role="status" data-testid="web-accounts-busy">
          {busyStatus}
        </span>
      )}

      {error && (
        <Alert
          role="alert"
          data-testid="web-accounts-error"
          icon={AlertCircle}
          title={error}
          onDismiss={() => setError(null)}
        />
      )}

      {login && (
        <WebLoginDialog
          onOpenBrowser={openNewLogin}
          onCloseBrowser={onCloseLogin}
          onLoginEnded={onLoginEnded}
          onClose={closeLoginDialog}
          finalFocus={mainButton}
        />
      )}

      {renaming && (
        <Dialog
          open
          onOpenChange={(_, reason) => {
            if (busy !== null) return
            if (reason === 'outside' && nameValue !== renaming.name) return
            setRenaming(null)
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
              <DialogTitle>Rename account</DialogTitle>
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
                  onPress={() => setRenaming(null)}
                >
                  Cancel
                </Button>
                <Button size="md" color="primary" type="submit" isDisabled={busy !== null}>
                  {busy === 'rename' ? 'Saving…' : 'Save'}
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
              : `Its logins are deleted from this PC.${
                  confirm.used ? afterRemoval(accounts, confirm.account.id) : ''
                }`
          }
          confirm={confirm.kind === 'logout' ? 'Log out' : 'Remove'}
          confirmDisabled={busy !== null}
          testId={confirm.kind === 'logout' ? 'web-account-logout' : 'web-account-remove'}
          onCancel={() => busy === null && setConfirm(null)}
          onConfirm={() => void runConfirm()}
        />
      )}
    </div>
  )
}
