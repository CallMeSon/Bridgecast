import * as fs from 'fs'
import { randomUUID } from 'crypto'
import { join } from 'path'

/** A renderer import that stops sending pages is cleaned up after this long without a page. */
export const STAGING_IDLE_MS = 10 * 60_000
/** More pages than any real deck: a bound on what one batch may write to disk. */
const MAX_PAGES = 5000

const BAD = 'The import result is not valid. Try importing the file again.'

interface Batch {
  dir: string
  pages: string[]
  timer: ReturnType<typeof setTimeout>
}

/**
 * Page PNGs a renderer import (PDF, image) sends one at a time, written to a temp folder as they
 * arrive, so a long deck is never held in memory whole nor copied in one IPC message. `take` hands
 * the files to the import, which removes the folder.
 */
export class PageStaging {
  private readonly batches = new Map<string, Batch>()

  constructor(
    private readonly makeDir: () => string,
    private readonly idleMs = STAGING_IDLE_MS
  ) {}

  /** Adds a page to `batch` (null starts a new one); returns the batch id. */
  async add(batch: string | null, png: Uint8Array): Promise<string> {
    if (!(png instanceof Uint8Array) || png.byteLength === 0) throw new Error(BAD)
    let id = batch
    let b: Batch | undefined
    if (id === null) {
      id = randomUUID()
      b = { dir: this.makeDir(), pages: [], timer: this.expire(id) }
      this.batches.set(id, b)
    } else {
      b = typeof id === 'string' ? this.batches.get(id) : undefined
      if (!b) throw new Error(BAD)
      clearTimeout(b.timer)
      b.timer = this.expire(id)
    }
    if (b.pages.length >= MAX_PAGES) throw new Error(BAD)
    const file = join(b.dir, `${String(b.pages.length + 1).padStart(3, '0')}.png`)
    b.pages.push(file)
    await fs.promises.writeFile(file, png)
    return id
  }

  /** The batch's folder and page files, in order; the caller removes the folder. */
  take(batch: string): { dir: string; pages: string[] } {
    const b = typeof batch === 'string' ? this.batches.get(batch) : undefined
    if (!b || b.pages.length === 0) throw new Error(BAD)
    clearTimeout(b.timer)
    this.batches.delete(batch)
    return { dir: b.dir, pages: b.pages }
  }

  private expire(id: string): ReturnType<typeof setTimeout> {
    const t = setTimeout(() => {
      const b = this.batches.get(id)
      if (!b) return
      this.batches.delete(id)
      fs.rmSync(b.dir, { recursive: true, force: true })
    }, this.idleMs)
    t.unref?.()
    return t
  }
}
