import {
  createContext,
  useContext,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ReactElement,
  type ReactNode,
  type RefObject,
  type SyntheticEvent
} from 'react'
import { Heading, Text } from 'react-aria-components'
import { PortalContainer, useCloseOnWindowLeave, usePortalContainer } from '../../ui/portal'
import { Dialog as AriaDialog, Modal, ModalOverlay } from '../application/modals/modal'
import { cx } from '../cx'

/** Why a dialog asks to close: `window` is its window going away (pop-out closed or docked back). */
export type DialogCloseReason = 'escape' | 'close' | 'outside' | 'window' | 'other'

interface Host {
  onOpenChange(open: boolean, reason: DialogCloseReason): void
  alert: boolean
}
const HostContext = createContext<Host | null>(null)

export interface DialogProps {
  open: boolean
  /** Only ever asks to close (`open` is false): every dialog here is opened by its owner. */
  onOpenChange(open: boolean, reason: DialogCloseReason): void
  /** A question that needs an answer: role alertdialog, and a click on the scrim does not close it. */
  alert?: boolean
  children: ReactNode
}

/** A modal dialog on the ui-v2 Modal parts, in the window of the panel that renders it. */
export function Dialog({ open, onOpenChange, alert = false, children }: DialogProps): ReactElement {
  useCloseOnWindowLeave(() => onOpenChange(false, 'window'))
  return (
    <HostContext.Provider value={{ onOpenChange, alert }}>
      {open ? children : null}
    </HostContext.Provider>
  )
}

type NativeHandlers = Partial<{
  [K in keyof HTMLElementEventMap]: (e: HTMLElementEventMap[K]) => void
}>

export interface DialogContentProps {
  /** `lg`: the two-column Settings width. */
  size?: 'default' | 'lg'
  className?: string
  children: ReactNode
  'data-testid'?: string
  /** Element, or function giving the element, to focus on open. */
  initialFocus?: RefObject<HTMLElement | null> | (() => HTMLElement | null | undefined)
  /** Focus target after close. Omitted: the modal gives the focus back to the opener. */
  finalFocus?: false | (() => HTMLElement | false | null)
  /** Keep clicks and keys (Escape apart) from bubbling through the React tree to the opener's parent. */
  contain?: boolean
  /** Native listeners on the scrim around the box (a drop anywhere, keys kept out of a parent). */
  viewportEvents?: NativeHandlers
}

const TABBABLE =
  'a[href],button:not(:disabled),input:not(:disabled):not([type=hidden]),select:not(:disabled),textarea:not(:disabled),[tabindex]:not([tabindex="-1"])'

/**
 * Scrim and box. The box traps Tab, closes on Escape and owns the keys (`data-no-shortcuts`);
 * select lists of the legacy Select portal into the box so a click in them is not "outside".
 */
export function DialogContent({
  size = 'default',
  className,
  children,
  initialFocus,
  finalFocus,
  viewportEvents,
  contain,
  'data-testid': testId
}: DialogContentProps): ReactElement | null {
  const host = useContext(HostContext)
  const container = usePortalContainer()
  const dialog = useRef<HTMLDivElement>(null)
  const [box, setBox] = useState<HTMLElement | null>(null)
  const events = useRef(viewportEvents)
  const final = useRef(finalFocus)
  const openChange = host?.onOpenChange
  // The box (the modal element) is where the legacy select lists portal.
  useLayoutEffect(() => {
    const content = dialog.current?.closest('[data-slot=dialog-content]')
    setBox(content?.parentElement?.parentElement ?? null)
  }, [])
  useLayoutEffect(() => {
    events.current = viewportEvents
    final.current = finalFocus
  })

  // Tab wraps inside the dialog. Listening on the dialog element keeps the keys of a list
  // that portals into the box (a sibling) out of this handler.
  useEffect(() => {
    const el = dialog.current
    if (!el || !openChange) return
    const onKey = (e: KeyboardEvent): void => {
      if (e.key === 'Tab') {
        const items = [...el.querySelectorAll<HTMLElement>(TABBABLE)].filter(
          (n) => n.getClientRects().length > 0
        )
        if (items.length === 0) return
        const first = items[0]
        const last = items[items.length - 1]
        const at = document.activeElement
        if (e.shiftKey && (at === first || at === el)) {
          e.preventDefault()
          last.focus()
        } else if (!e.shiftKey && at === last) {
          e.preventDefault()
          first.focus()
        }
      }
    }
    el.addEventListener('keydown', onKey)
    return () => el.removeEventListener('keydown', onKey)
  }, [openChange])

  // Once, on open (the function changes identity every render).
  const first = useRef(initialFocus)
  useEffect(() => {
    const f = first.current
    if (!f) return
    const target = typeof f === 'function' ? f() : f.current
    if (target instanceof HTMLElement) target.focus()
  }, [])

  // Focus goes back to the opener at once (the modal's own restore waits a frame); a function
  // final focus runs after that, `false` leaves it to the caller.
  const opener = useRef<Element | null>(document.activeElement)
  useLayoutEffect(
    () => () => {
      const el = opener.current
      if (final.current !== undefined || !(el instanceof HTMLElement)) return
      // After the modal's own teardown, which parks the focus on the body for a frame.
      queueMicrotask(() => {
        if (el.isConnected && (!document.activeElement || document.activeElement === document.body))
          el.focus()
      })
    },
    []
  )
  useEffect(
    () => () => {
      const f = final.current
      if (typeof f !== 'function') return
      window.setTimeout(() => {
        const el = f()
        if (el) el.focus()
      }, 0)
    },
    []
  )

  // React Aria makes the outside inert from the main window's body, also for a dialog in a
  // pop-out: free the main window and make the pop-out's own content inert instead.
  useEffect(() => {
    const doc = dialog.current?.ownerDocument
    if (!doc || doc === document) return
    const free = (): void => {
      if (document.body.inert) document.body.inert = false
    }
    free()
    const observer = new MutationObserver(free)
    observer.observe(document.body, { attributes: true, attributeFilter: ['inert'] })
    const others = [...doc.body.children].filter(
      (el) => !el.contains(dialog.current) && !(el as HTMLElement).inert
    ) as HTMLElement[]
    others.forEach((el) => (el.inert = true))
    return () => {
      observer.disconnect()
      others.forEach((el) => (el.inert = false))
    }
  }, [])

  // React Aria leaves the scrim's mousedown alone, so a click on it parks the focus on the body
  // for a frame and an Escape pressed then is lost.
  useEffect(() => {
    const el = dialog.current?.closest<HTMLElement>('[data-slot=dialog-viewport]')
    if (!el) return
    const keep = (e: MouseEvent): void => {
      if (e.target === el) e.preventDefault()
    }
    el.addEventListener('mousedown', keep)
    return () => el.removeEventListener('mousedown', keep)
  }, [])

  const eventNames = Object.keys(viewportEvents ?? {}).join()
  useEffect(() => {
    const el = dialog.current?.closest<HTMLElement>('[data-slot=dialog-viewport]')
    if (!el || !eventNames) return
    const on = eventNames.split(',') as (keyof HTMLElementEventMap)[]
    const handlers = on.map((n) => {
      const h = (e: Event): void => (events.current?.[n] as ((e: Event) => void) | undefined)?.(e)
      el.addEventListener(n, h)
      return [n, h] as const
    })
    return () => handlers.forEach(([n, h]) => el.removeEventListener(n, h))
  }, [eventNames])

  if (!host) return null
  const alert = host.alert
  const overlay = (
    <ModalOverlay
      isOpen
      // Only while entering: a lasting `duration-*` also transitions the size on resize.
      className={(s) => (s.isEntering ? 'duration-150' : '')}
      isDismissable={!alert}
      isKeyboardDismissDisabled
      shouldCloseOnInteractOutside={(el) => (el as HTMLElement).dataset?.slot === 'dialog-viewport'}
      onOpenChange={(o) => {
        if (!o) openChange?.(false, 'outside')
      }}
      UNSTABLE_portalContainer={container ?? undefined}
      data-slot="dialog-viewport"
      // Above dockview's sash (z 99); the overlay's own class stays at z-50.
      style={{ zIndex: 200 }}
    >
      <Modal
        className={(s) =>
          cx(
            'flex flex-col',
            s.isEntering && 'duration-200',
            size === 'lg' ? 'max-w-4xl' : 'max-w-md',
            className
          )
        }
      >
        <PortalContainer.Provider value={box ?? container}>
          {/* Around the dialog element: a click on its text focuses that element, and Escape
              from there must close too. */}
          <div
            className="contents"
            // React bubbling: a control that used Escape (a confirmation, an open list) has
            // stopped it already; a list portaled into the box is outside this element.
            onKeyDown={(e) => {
              if (e.key !== 'Escape' || e.defaultPrevented) return
              if (!e.currentTarget.contains(e.target as Node)) return
              e.stopPropagation()
              openChange?.(false, 'escape')
            }}
          >
            <AriaDialog
              role={alert ? 'alertdialog' : 'dialog'}
              data-slot="dialog-content"
              data-open=""
              data-no-shortcuts=""
              data-testid={testId}
              className="flex min-h-0 flex-col"
            >
              <div ref={dialog} className="flex min-h-0 flex-1 flex-col">
                {children}
              </div>
            </AriaDialog>
          </div>
        </PortalContainer.Provider>
      </Modal>
    </ModalOverlay>
  )
  if (!contain) return overlay
  // Portal events still bubble through the React tree: stop them at a wrapper.
  const stop = (e: SyntheticEvent): void => e.stopPropagation()
  return (
    <div
      className="contents"
      onClick={stop}
      onKeyUp={stop}
      onPointerDown={stop}
      onKeyDown={(e) => {
        if (e.key !== 'Escape') stop(e)
      }}
    >
      {overlay}
    </div>
  )
}

/** Names the dialog (the dialog wires `aria-labelledby`). */
export function DialogTitle({
  className,
  children
}: {
  className?: string
  children: ReactNode
}): ReactElement {
  return (
    <Heading
      slot="title"
      data-slot="dialog-title"
      className={cx('m-0 flex-1 text-md font-semibold text-primary', className)}
    >
      {children}
    </Heading>
  )
}

/** The text under the title. */
export function DialogDescription({
  className,
  children
}: {
  className?: string
  children: ReactNode
}): ReactElement {
  return (
    <Text
      slot="description"
      elementType="p"
      data-slot="dialog-description"
      className={cx('m-0 text-sm text-tertiary', className)}
    >
      {children}
    </Text>
  )
}
