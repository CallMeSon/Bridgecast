import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useLayoutEffect,
  type FC,
  type ReactElement,
  type ReactNode,
  type RefObject
} from 'react'
import { useCloseOnWindowEvents, useCloseOnWindowLeave, usePortalContainer } from '../../ui/portal'
import { Dropdown } from '../base/dropdown/dropdown'
import { DropdownDestructiveItem } from '../dropdown-destructive-item'
import { AnchoredPopover } from './anchored'

export interface MenuShellProps {
  at?: { x: number; y: number }
  anchorRef?: RefObject<Element | null>
  /** Escape, a press outside, an item, Tab, the window blurring, resizing or going away. */
  onClose(): void
  /**
   * Where focus goes when the menu closes with the keyboard: the anchor when omitted. A mouse
   * close leaves no focus behind, so the next Space is still Next.
   */
  returnTo?: (doc: Document) => HTMLElement | null
  /** Set while the box asks a question: it is then an `alertdialog` with its own name and id. */
  question?: { 'aria-label': string; 'data-testid': string }
  children: ReactNode
}

const BOX = { 'data-slot': 'menu-content', 'data-open': '', 'data-no-shortcuts': '' } as const

/**
 * Two things React Aria's menu item does not do: keep `title`, and leave a disabled item as a
 * stop of the arrow keys, so its state and reason can be read. Both are set on the element, and
 * a disabled item is not `isDisabled`: its press does nothing.
 */
const marks =
  (title?: string, disabled?: boolean) =>
  (el: Element | null): void => {
    if (!el) return
    if (title) el.setAttribute('title', title)
    else el.removeAttribute('title')
    if (disabled) el.setAttribute('aria-disabled', 'true')
    else el.removeAttribute('aria-disabled')
  }

/** Whether the open menu was opened with the keyboard: then its first item takes the focus. */
const ByKeyboard = createContext(false)

const OFF = 'cursor-not-allowed opacity-50'
const nothing = (): void => {}

/** The box of the console menus: open at a point or under a button, until it asks to close. */
export function MenuShell({
  at,
  anchorRef,
  onClose,
  returnTo,
  question,
  children
}: MenuShellProps): ReactElement {
  const container = usePortalContainer()
  const keyboard = useRef(false)
  // The popover would hand the focus back to whatever had it, also after a mouse close. Take
  // it off before the popover looks; the keyboard path puts it back itself (below).
  const [{ opener, byKeyboard }] = useState(() => {
    const active = container?.ownerDocument.activeElement as HTMLElement | null | undefined
    if (!active || active === active.ownerDocument.body) return { opener: null, byKeyboard: false }
    const byKeyboard = active.matches(':focus-visible')
    active.blur()
    return { opener: active, byKeyboard }
  })
  // The first item takes the focus as soon as it is in the page: React Aria's own autofocus
  // comes a few hundred ms late with sections, and a key pressed meanwhile is lost. Opened by
  // the pointer, the menu itself takes it: Space must not run an item nobody chose.
  const box = useRef<HTMLDivElement>(null)
  useLayoutEffect(() => {
    const el = box.current
    const win = el?.ownerDocument.defaultView
    if (!win) return
    let frame = 0
    let tries = 60
    const enter = (): void => {
      const first = el!.querySelector<HTMLElement>(
        byKeyboard ? '[role^=menuitem]:not([aria-disabled=true])' : '[role=menu]'
      )
      first?.focus()
      if (first && el!.ownerDocument.activeElement === first) return
      if (--tries > 0) frame = win.requestAnimationFrame(enter)
    }
    enter()
    return () => win.cancelAnimationFrame(frame)
  }, [byKeyboard])
  const back = useRef(returnTo)
  useEffect(() => {
    back.current = returnTo
  })
  useCloseOnWindowLeave(onClose)
  useCloseOnWindowEvents(true, onClose, true)

  useEffect(() => {
    const doc = container?.ownerDocument
    if (!doc) return
    const anchor = anchorRef?.current as HTMLElement | null | undefined
    // The key or press that is closing the menu; capture, before anything stops it.
    const key = (): void => {
      keyboard.current = true
    }
    const press = (): void => {
      keyboard.current = false
    }
    doc.addEventListener('keydown', key, true)
    doc.addEventListener('pointerdown', press, true)
    return () => {
      doc.removeEventListener('keydown', key, true)
      doc.removeEventListener('pointerdown', press, true)
      // After the popover has gone. An item that moved the focus elsewhere keeps it.
      doc.defaultView?.setTimeout(() => {
        const at = doc.activeElement
        if (keyboard.current && (!at || at === doc.body))
          (back.current?.(doc) ?? anchor ?? opener)?.focus()
      }, 0)
    }
  }, [container, anchorRef, opener])

  return (
    <AnchoredPopover
      at={at}
      anchorRef={anchorRef}
      placement={at ? 'bottom start' : 'bottom end'}
      dismiss
      onClose={onClose}
      className="w-62 rounded-lg"
    >
      <div
        ref={box}
        {...(question && { ...question, role: 'alertdialog', ...BOX })}
        className="flex min-h-0 flex-col"
        onKeyDown={(e) => {
          // Tab closes the menu, and the question too.
          if (e.key !== 'Tab') return
          e.preventDefault()
          onClose()
        }}
      >
        <ByKeyboard.Provider value={byKeyboard}>{children}</ByKeyboard.Provider>
      </div>
    </AnchoredPopover>
  )
}

export function MenuList({
  onClose,
  children,
  ...name
}: {
  onClose(): void
  'aria-label': string
  'data-testid': string
  children: ReactNode
}): ReactElement {
  const byKeyboard = useContext(ByKeyboard)
  return (
    <Dropdown.Menu
      {...name}
      {...BOX}
      className="min-h-0"
      autoFocus={byKeyboard ? 'first' : true}
      onClose={onClose}
    >
      {children}
    </Dropdown.Menu>
  )
}

export interface MenuItemProps {
  label: string
  icon?: FC<{ className?: string }>
  /** Key hint or short consequence ("HOLD first") at the end. */
  addon?: string
  destructive?: boolean
  disabled?: boolean
  title?: string
  /** Stay open after the press (the item turns the box into a question). */
  keepOpen?: boolean
  onAction(): void
}

export function MenuItem({
  label,
  destructive,
  disabled,
  keepOpen,
  title,
  onAction,
  ...props
}: MenuItemProps): ReactElement {
  const shared = {
    ...props,
    ...({ ref: marks(title, disabled) } as object),
    id: label,
    textValue: label,
    className: disabled ? OFF : undefined,
    onAction: disabled ? nothing : onAction,
    shouldCloseOnSelect: !keepOpen && !disabled
  }
  return destructive ? (
    <DropdownDestructiveItem label={label} {...shared} />
  ) : (
    <Dropdown.Item label={label} {...shared} />
  )
}

export interface MenuChoice {
  value: string
  label: string
  title?: string
  disabled?: boolean
  /** Extra attributes of the row (`data-layout`, `data-panel`). */
  data?: Record<`data-${string}`, string>
}

/**
 * A named group of choices: one chosen (radio items) or any number (checkbox items). A press
 * closes the menu.
 */
export function MenuChoices({
  heading,
  mode = 'single',
  chosen,
  choices,
  onChoose
}: {
  heading: string
  mode?: 'single' | 'multiple'
  chosen: readonly string[]
  choices: readonly MenuChoice[]
  onChoose(value: string): void
}): ReactElement {
  return (
    <Dropdown.Section
      aria-label={heading}
      selectionMode={mode}
      selectedKeys={chosen.map((v) => `${heading}:${v}`)}
    >
      <Dropdown.SectionHeader
        data-slot="menu-label"
        aria-hidden="true"
        className="block min-h-0 border-0 bg-transparent px-4 pt-1.5 pb-0.5 text-xs font-semibold text-tertiary"
      >
        {heading}
      </Dropdown.SectionHeader>
      {choices.map((c) => (
        <Dropdown.Item
          key={c.value}
          id={`${heading}:${c.value}`}
          label={c.label}
          textValue={c.label}
          className={c.disabled ? OFF : undefined}
          shouldCloseOnSelect={!c.disabled}
          onAction={c.disabled ? nothing : () => onChoose(c.value)}
          {...({ ref: marks(c.title, c.disabled) } as object)}
          {...c.data}
        />
      ))}
    </Dropdown.Section>
  )
}

export const MenuSeparator = Dropdown.Separator
