// Debounced writer for the working layout. No DOM: the caller supplies write and the timer.
export interface LayoutSaver {
  /** Schedules a write of what `get` returns when the delay ends; the last getter wins. */
  save(get: () => string): void
  /** Writes a pending save now. */
  flush(): void
  /** Flushes, then ignores every later save (the window is closing). */
  freeze(): void
}

export function createLayoutSaver(opts: {
  write(json: string): void
  delayMs: number
  schedule?(fn: () => void, ms: number): unknown
  cancel?(handle: unknown): void
}): LayoutSaver {
  const schedule = opts.schedule ?? ((fn, ms) => setTimeout(fn, ms))
  const cancel = opts.cancel ?? ((h) => clearTimeout(h as ReturnType<typeof setTimeout>))
  let pending: (() => string) | null = null
  let handle: unknown = null
  let frozen = false

  const flush = (): void => {
    if (handle !== null) cancel(handle)
    handle = null
    const get = pending
    pending = null
    if (get) opts.write(get())
  }
  return {
    save(get) {
      if (frozen) return
      pending = get
      if (handle === null) handle = schedule(flush, opts.delayMs)
    },
    flush,
    freeze() {
      // Frozen first: a flush that throws must not leave the saver open.
      frozen = true
      flush()
    }
  }
}
