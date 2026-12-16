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

interface Rect {
  left: number
  top: number
  width: number
  height: number
}

type Box = Rect & { borderRadius: string }

export type FileZone = { zone: 'kv' | 'decks'; box: Box } | null

/**
 * The highlight of a zone, flush with the panel: the deck area (the panel without its Key visual
 * block, below it or a column beside it) or the block itself. Top corners meet the tab row and
 * stay square; a bottom corner takes the panel's `radius` only where it is a corner of the panel.
 */
export function zoneBox(
  zone: 'kv' | 'decks',
  panel: Rect,
  kv: Rect | null,
  side: boolean,
  radius: string
): Box {
  const panelRight = panel.left + panel.width
  const panelBottom = panel.top + panel.height
  let [left, top, right, bottom] = [panel.left, panel.top, panelRight, panelBottom]
  if (kv && zone === 'kv') {
    left = Math.max(left, kv.left)
    top = Math.max(top, kv.top)
    right = Math.min(right, kv.left + kv.width)
    bottom = Math.min(bottom, kv.top + kv.height)
  } else if (kv && side) right = Math.min(right, kv.left)
  else if (kv) bottom = Math.min(bottom, kv.top)
  // 1 px of slack: dockview sizes are fractional.
  const atBottom = bottom > panelBottom - 1
  const bl = atBottom && left < panel.left + 1 ? radius : '0px'
  const br = atBottom && right > panelRight - 1 ? radius : '0px'
  return {
    left,
    top,
    width: Math.max(0, right - left),
    height: Math.max(0, bottom - top),
    borderRadius: `0px 0px ${br} ${bl}`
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
    const zone = kv?.contains(target) ? 'kv' : 'decks'
    if (zone === 'kv' && !kvEditable) return setOver(null)
    // The dock's content box carries the panel's corner radius (0 with the Square panel style).
    const frame = el.closest('.dv-render-overlay, .dv-content-container') ?? el
    const box = zoneBox(
      zone,
      el.getBoundingClientRect(),
      kv?.getBoundingClientRect() ?? null,
      el.dataset.kv === 'side',
      el.ownerDocument.defaultView!.getComputedStyle(frame).borderBottomLeftRadius
    )
    setOver({ zone, box })
    e.preventDefault()
    e.dataTransfer.dropEffect = 'copy'
  }
  return { over, onDragOver }
}
