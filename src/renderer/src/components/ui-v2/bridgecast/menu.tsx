import {
  createContext,
  useContext,
  useEffect,
  useRef,
  useState,
  useLayoutEffect,
  type FC,
  type KeyboardEvent,
  type ReactElement,
  type ReactNode,
  type RefObject
} from 'react'
import { MenuItem as AriaMenuItem } from 'react-aria-components'
import { cn } from '../../../lib/cn'
import { useCloseOnWindowEvents, useCloseOnWindowLeave, usePortalContainer } from '../../ui/portal'
import { SWITCH_THUMB, SWITCH_TRACK } from '../../ui/switch'
import { SEGMENT } from '../../ui/toggle'
import { Dropdown } from '../base/dropdown/dropdown'
import { DropdownDestructiveItem } from '../dropdown-destructive-item'
import { AnchoredPopover } from './anchored'
import { menuStep } from './menu-step'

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
  /** For a menu with rows of side-by-side choices beside a label. */
  wide?: boolean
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
  wide,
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
    const enter = (): boolean => {
      const first = el!.querySelector<HTMLElement>(
        byKeyboard ? '[role^=menuitem]:not([aria-disabled=true])' : '[role=menu]'
      )
      first?.focus()
      return !!first && el!.ownerDocument.activeElement === first
    }
    // The items come a render after the box. Take them as they arrive: by the next frame a key
    // may already have been pressed with the focus on nothing.
    const items = new win.MutationObserver(() => enter() && stop())
    const stop = (): void => {
      items.disconnect()
      win.cancelAnimationFrame(frame)
    }
    const retry = (): void => {
      if (enter()) stop()
      else if (--tries > 0) frame = win.requestAnimationFrame(retry)
    }
    items.observe(el!, { childList: true, subtree: true })
    retry()
    return stop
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
      className={cn(wide ? 'w-68' : 'w-62', 'rounded-lg')}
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
    <div className="contents" onKeyDownCapture={stepRows}>
      <Dropdown.Menu
        {...name}
        {...BOX}
        className="min-h-0"
        // From the keyboard MenuShell has already focused the first item. React Aria's own
        // autofocus runs after that and would take the focus back over a key pressed meanwhile.
        autoFocus={!byKeyboard}
        onClose={onClose}
      >
        {children}
      </Dropdown.Menu>
    </div>
  )
}

/** Arrow keys over rows of side-by-side items. Moving only moves the focus: nothing is chosen. */
function stepRows(e: KeyboardEvent<HTMLDivElement>): void {
  const items = [...e.currentTarget.querySelectorAll<HTMLElement>('[role^=menuitem]')]
  const to = menuStep(
    items.map((el) => ({
      row: el.querySelector('[data-row]')?.getAttribute('data-row') ?? null,
      checked: el.getAttribute('aria-checked') === 'true',
      disabled: el.getAttribute('aria-disabled') === 'true'
    })),
    items.indexOf(e.target as HTMLElement),
    e.key
  )
  if (to === null) return
  e.preventDefault()
  e.stopPropagation()
  items[to].focus()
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
}

/** A named group of choices, one chosen (radio items). A press closes the menu. */
export function MenuChoices({
  heading,
  chosen,
  choices,
  onChoose
}: {
  heading: string
  chosen: readonly string[]
  choices: readonly MenuChoice[]
  onChoose(value: string): void
}): ReactElement {
  return (
    <Dropdown.Section
      aria-label={heading}
      selectionMode="single"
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
          onAction={() => onChoose(c.value)}
          // Without it React Aria keeps a menu of choices open on Space.
          shouldCloseOnSelect
        />
      ))}
    </Dropdown.Section>
  )
}

const ROW = 'flex items-center px-4 py-1'
/** The `border-0 bg-transparent p-0` undo the console's global `header` bar styles. */
const ROW_LABEL =
  'block min-h-0 min-w-0 flex-1 truncate border-0 bg-transparent p-0 text-sm font-semibold text-secondary'
/** One piece of the segmented track: the items are siblings, so each draws its part of it. */
const PIECE =
  'cursor-pointer border-y border-border-secondary bg-bg-tertiary py-0.5 pr-0.5 outline-hidden first-of-type:rounded-l-md first-of-type:border-l first-of-type:pl-0.5 last-of-type:rounded-r-md last-of-type:border-r dark:bg-bg-primary'
const RING = 'outline-2 -outline-offset-2 outline-focus-ring outline-solid'

/** A label with a segmented choice beside it, one radio item per segment. */
export function MenuSegments({
  label,
  chosen,
  choices,
  onChoose
}: {
  label: string
  chosen: string
  /** `name`: the accessible name when the shown label is shortened. */
  choices: readonly { value: string; label: string; name?: string; title?: string }[]
  onChoose(value: string): void
}): ReactElement {
  return (
    <Dropdown.Section
      aria-label={label}
      selectionMode="single"
      selectedKeys={[`${label}:${chosen}`]}
      className={ROW}
    >
      <Dropdown.SectionHeader aria-hidden="true" className={ROW_LABEL}>
        {label}
      </Dropdown.SectionHeader>
      {choices.map((c) => (
        <AriaMenuItem
          key={c.value}
          id={`${label}:${c.value}`}
          textValue={c.name ?? c.label}
          aria-label={c.name ?? c.label}
          className={PIECE}
          onAction={() => onChoose(c.value)}
          {...({ ref: marks(c.title) } as object)}
        >
          {({ isSelected, isFocusVisible }) => (
            <span
              data-row={label}
              data-checked={isSelected || undefined}
              className={cn(SEGMENT, 'px-2 text-xs', isFocusVisible && RING)}
            >
              {c.label}
            </span>
          )}
        </AriaMenuItem>
      ))}
    </Dropdown.Section>
  )
}

/** A label with small icon buttons beside it, each a menu item of its own. */
export function MenuButtons({
  label,
  buttons
}: {
  label: string
  buttons: readonly {
    label: string
    icon: FC<{ className?: string }>
    title: string
    disabled?: boolean
    onAction(): void
  }[]
}): ReactElement {
  return (
    <Dropdown.Section aria-label={label} className={cn(ROW, 'gap-1')}>
      <Dropdown.SectionHeader aria-hidden="true" className={ROW_LABEL}>
        {label}
      </Dropdown.SectionHeader>
      {buttons.map(({ icon: Icon, ...b }) => (
        <AriaMenuItem
          key={b.label}
          id={b.label}
          textValue={b.label}
          aria-label={b.label}
          className={cn('rounded-md outline-hidden', b.disabled ? OFF : 'cursor-pointer')}
          onAction={b.disabled ? nothing : b.onAction}
          shouldCloseOnSelect={!b.disabled}
          {...({ ref: marks(b.title, b.disabled) } as object)}
        >
          {({ isFocused, isFocusVisible }) => (
            <span
              data-row={label}
              className={cn(
                'flex size-7 items-center justify-center rounded-md border border-border-secondary text-fg-quaternary',
                isFocused && 'bg-primary_hover',
                isFocusVisible && RING
              )}
            >
              <Icon className="size-4 stroke-2" />
            </span>
          )}
        </AriaMenuItem>
      ))}
    </Dropdown.Section>
  )
}

/** One row that is a checkbox item, drawn as a switch. */
export function MenuSwitch({
  label,
  on,
  title,
  onToggle
}: {
  label: string
  on: boolean
  title?: string
  onToggle(): void
}): ReactElement {
  const state = on ? { 'data-checked': true } : { 'data-unchecked': true }
  return (
    <Dropdown.Section aria-label={label} selectionMode="multiple" selectedKeys={on ? [label] : []}>
      <AriaMenuItem
        id={label}
        textValue={label}
        className="cursor-pointer px-1.5 py-px outline-hidden"
        onAction={onToggle}
        {...({ ref: marks(title) } as object)}
      >
        {({ isFocused, isFocusVisible }) => (
          <span
            className={cn(
              'flex items-center rounded-md px-2.5 py-2',
              isFocused && 'bg-primary_hover',
              isFocusVisible && RING
            )}
          >
            <span className={ROW_LABEL}>{label}</span>
            <span aria-hidden="true" data-size="default" {...state} className={SWITCH_TRACK}>
              <span {...state} className={SWITCH_THUMB} />
            </span>
          </span>
        )}
      </AriaMenuItem>
    </Dropdown.Section>
  )
}

export const MenuSeparator = Dropdown.Separator
