import { useEffect, useRef, useState, type RefObject } from 'react'
import { listenOperatorWindows } from '../operator-windows'
import { hasFiles } from '../model'

export interface DroppedItems {
  files: File[]
  /** Dropped folders (a folder arrives as a content-less File; `api.pathForFile` gives its path). */
  folders: File[]
}

/** Splits a drop into files and folders (a folder also arrives as a File without content). */
export function readDrop(dt: DataTransfer): DroppedItems {
  const files: File[] = []
  const folders: File[] = []
  const items = Array.from(dt.items ?? []).filter((it) => it.kind === 'file')
  if (items.length === 0) return { files: Array.from(dt.files), folders }
  for (const it of items) {
    const entry = it.webkitGetAsEntry?.()
    const file = it.getAsFile()
    if (!file) continue
    if (entry?.isDirectory) folders.push(file)
    else files.push(file)
  }
  return { files, folders }
}

/**
 * A file dragged over any operator window where no drop zone took it: the cursor says so and
 * Chromium never opens the file. Zones call preventDefault first; this leaves those alone.
 */
export function refuseStrayFileDrops(): () => void {
  const refuse = (e: DragEvent): void => {
    if (!hasFiles(e.dataTransfer?.types) || e.defaultPrevented) return
    e.preventDefault()
    if (e.type !== 'drop' && e.dataTransfer) e.dataTransfer.dropEffect = 'none'
  }
  const stops = (['dragenter', 'dragover', 'drop'] as const).map((t) =>
    listenOperatorWindows(t, refuse)
  )
  return () => stops.forEach((stop) => stop())
}

interface Box {
  left: number
  top: number
  width: number
  height: number
}

export type FileZone = { zone: 'kv' } | { zone: 'decks'; box: Box } | null

/** The deck area: the panel without its Key visual block (below it, or a column beside it). */
export function deckBox(panel: Box, kv: Box | null, side: boolean): Box {
  const inset = 4
  let { width, height } = panel
  if (kv && side) width = Math.min(width, kv.left - panel.left)
  else if (kv) height = Math.min(height, kv.top - panel.top)
  return {
    left: panel.left + inset,
    top: panel.top + inset,
    width: Math.max(0, width - 2 * inset),
    height: Math.max(0, height - 2 * inset)
  }
}

/**
 * Which of the Decks panel's two drop zones a file drag is over. `onDragOver` goes on the panel;
 * the zone clears when the drag moves outside it, leaves the window, drops or is cancelled.
 */
export function useFileZone(
  panel: RefObject<HTMLElement | null>,
  kvEditable: boolean
): { over: FileZone; onDragOver(e: React.DragEvent<HTMLElement>): void } {
  const [over, setOver] = useState<FileZone>(null)
  const depth = useRef(new Map<EventTarget, number>())
  useEffect(() => {
    const clear = (): void => {
      depth.current.clear()
      setOver(null)
    }
    const d = depth.current
    const stops = [
      listenOperatorWindows('dragenter', (e) => {
        const w = e.currentTarget!
        if (hasFiles(e.dataTransfer?.types)) d.set(w, (d.get(w) ?? 0) + 1)
      }),
      listenOperatorWindows('dragleave', (e) => {
        if (!hasFiles(e.dataTransfer?.types)) return
        const w = e.currentTarget!
        const n = (d.get(w) ?? 0) - 1
        if (n > 0) return void d.set(w, n)
        d.delete(w)
        if (w === panel.current?.ownerDocument.defaultView) setOver(null)
      }),
      listenOperatorWindows('dragover', (e) => {
        if (!panel.current?.contains(e.target as Node)) setOver(null)
      }),
      listenOperatorWindows('drop', clear, true),
      listenOperatorWindows('dragend', clear, true),
      listenOperatorWindows('blur', clear),
      listenOperatorWindows('keydown', (e) => {
        if (e.key === 'Escape') clear()
      })
    ]
    return () => stops.forEach((stop) => stop())
  }, [panel])
  const onDragOver = (e: React.DragEvent<HTMLElement>): void => {
    const el = e.currentTarget
    const target = e.target as Element
    // Menus and dialogs of the panel are portals: React bubbles their events here.
    if (!hasFiles(e.dataTransfer.types) || !el.contains(target)) return
    const kv = el.querySelector('.kv-block')
    if (kv?.contains(target)) {
      if (!kvEditable) return setOver(null)
      setOver((o) => (o?.zone === 'kv' ? o : { zone: 'kv' }))
    } else {
      const box = deckBox(
        el.getBoundingClientRect(),
        kv?.getBoundingClientRect() ?? null,
        el.dataset.kv === 'side'
      )
      setOver({ zone: 'decks', box })
    }
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }
  return { over, onDragOver }
}
