// The windows that carry operator controls: the main window and every pop-out. Key handling and
// the focus ring bind to all of them, so a key works wherever the focus is.

/** A set of windows. A callback given to `each` runs for the current and every later window. */
export function createWindowRegistry<W>(): {
  add(w: W): () => void
  each(cb: (w: W) => void | (() => void)): () => void
  /** Cleanups still held (tests: a disposed callback must leave none). */
  held(): number
} {
  const windows = new Map<W, Set<() => void>>()
  const subscribers = new Set<(w: W) => void>()
  return {
    add(w) {
      if (!windows.has(w)) {
        windows.set(w, new Set())
        subscribers.forEach((s) => s(w))
      }
      return () => {
        // Each cleanup runs once; the set is emptied first.
        const cleanups = windows.get(w)
        windows.delete(w)
        cleanups?.forEach((c) => c())
      }
    },
    each(cb) {
      const mine = new Set<() => void>()
      const visit = (w: W): void => {
        const cleanup = cb(w)
        if (!cleanup) return
        let done = false
        const once = (): void => {
          if (done) return
          done = true
          mine.delete(once)
          windows.get(w)?.delete(once)
          cleanup()
        }
        mine.add(once)
        windows.get(w)?.add(once)
      }
      subscribers.add(visit)
      windows.forEach((_, w) => visit(w))
      return () => {
        subscribers.delete(visit)
        ;[...mine].forEach((c) => c())
      }
    },
    held: () => [...windows.values()].reduce((n, set) => n + set.size, 0)
  }
}

type Listener = (e: never) => void
interface Target {
  addEventListener(type: string, fn: never, opts?: boolean | AddEventListenerOptions): void
  removeEventListener(type: string, fn: never, opts?: boolean | AddEventListenerOptions): void
}

/** The same listener, with the same options, on every window of the registry. */
export function listenOn<W extends Target>(
  reg: Pick<ReturnType<typeof createWindowRegistry<W>>, 'each'>,
  type: string,
  fn: Listener,
  opts?: boolean | AddEventListenerOptions
): () => void {
  return reg.each((w) => {
    w.addEventListener(type, fn as never, opts)
    return () => w.removeEventListener(type, fn as never, opts)
  })
}

export const operatorWindows = createWindowRegistry<Window>()
// The main window; pop-outs are added by the dock.
if (typeof window !== 'undefined') operatorWindows.add(window)

export function listenOperatorWindows<K extends keyof WindowEventMap>(
  type: K,
  fn: (e: WindowEventMap[K]) => void,
  opts?: boolean | AddEventListenerOptions
): () => void {
  return listenOn(operatorWindows, type, fn as Listener, opts)
}

/** The document an event happened in (a key from a pop-out has the pop-out's document). */
export function docOf(e: Event): Document {
  const t = e.target as Node | null
  return t?.nodeType === 9 ? (t as Document) : (t?.ownerDocument ?? document)
}

/**
 * Operator focus ring for one window: after a mouse press the ring stays off buttons, Tab brings
 * it back. Focus itself never moves (dialogs and the gear depend on it).
 */
export function installFocusRing(win: Window): () => void {
  const root = win.document.documentElement
  const down = (): void => {
    root.dataset.input = 'mouse'
  }
  const key = (e: KeyboardEvent): void => {
    if (e.key === 'Tab') delete root.dataset.input
    // Arrow navigation inside a tablist, radiogroup or menu needs a visible position. Arrows
    // elsewhere (a clicker during a show) leave the ring off.
    else if (
      ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'].includes(e.key) &&
      (e.target as Element | null)?.closest?.('[role=tablist], [role=radiogroup], [role=menu]')
    )
      delete root.dataset.input
  }
  win.addEventListener('pointerdown', down, true)
  win.addEventListener('keydown', key, true)
  return () => {
    win.removeEventListener('pointerdown', down, true)
    win.removeEventListener('keydown', key, true)
  }
}

export type TabKeyAction = 'block' | 'contain' | 'pass'

/**
 * What to do with a key pressed on a dockview tab. dockview handles it without stopping it:
 * Delete / Backspace on the Program tab would close Program (`block`, before dockview); the keys
 * a tab uses itself must not also be Next (`contain`, after dockview); the rest goes on.
 */
export function tabKeyPolicy(key: string, tabIsProgram: boolean, mod: boolean): TabKeyAction {
  if ((key === 'Delete' || key === 'Backspace') && tabIsProgram) return 'block'
  if (mod) return 'pass'
  return ['ArrowLeft', 'ArrowRight', 'Home', 'End', 'Enter', ' '].includes(key) ? 'contain' : 'pass'
}

const tabOf = (el: EventTarget | null): HTMLElement | null =>
  (el as Element | null)?.closest?.<HTMLElement>('.dv-tab') ?? null

/** The tab key rules for one window (its document holds dockview's tabs). */
export function installTabKeys(win: Window): () => void {
  const doc = win.document
  const policy = (e: KeyboardEvent): TabKeyAction => {
    const tab = tabOf(e.target)
    return tab
      ? tabKeyPolicy(
          e.key,
          tab.dataset.tabPanelId === 'program',
          e.ctrlKey || e.altKey || e.metaKey
        )
      : 'pass'
  }
  // Capture: before dockview's own handler on the tab.
  const before = (e: KeyboardEvent): void => {
    if (policy(e) !== 'block') return
    e.preventDefault()
    e.stopPropagation()
  }
  // Bubble on the document: dockview has run, and the window's shortcuts have not.
  const after = (e: KeyboardEvent): void => {
    if (policy(e) === 'contain') e.stopPropagation()
  }
  // A mouse click or drag must not leave focus on a tab: Space and the clicker's arrows there
  // would no longer take the next slide.
  const release = (): void => {
    const el = doc.activeElement
    if (el && tabOf(el)) (el as HTMLElement).blur()
  }
  doc.addEventListener('keydown', before, true)
  doc.addEventListener('keydown', after)
  doc.addEventListener('pointerup', release)
  doc.addEventListener('dragend', release)
  return () => {
    doc.removeEventListener('keydown', before, true)
    doc.removeEventListener('keydown', after)
    doc.removeEventListener('pointerup', release)
    doc.removeEventListener('dragend', release)
  }
}
