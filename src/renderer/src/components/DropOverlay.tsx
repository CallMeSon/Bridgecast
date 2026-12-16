import { useEffect, useRef, useState } from 'react'
import { Upload01 } from './icons'
import { hasFiles } from '../model'
import { readDrop, type DroppedItems } from './file-drop'

/**
 * Full-window overlay while files from outside are dragged over the window
 * (counter-based dragenter/dragleave, like the mockup). Drags that reorder
 * decks or slides carry no Files and are ignored. Dropping anywhere imports.
 * Home only: the console has its own two zones (`file-drop.ts`).
 */
export function DropOverlay({
  onDrop,
  disabled = false
}: {
  onDrop(items: DroppedItems): void
  /** A dialog takes the drop itself: no overlay and no import, but the file never opens. */
  disabled?: boolean
}): React.JSX.Element {
  const [on, setOn] = useState(false)
  const depth = useRef(0)
  const off = useRef(disabled)
  useEffect(() => {
    off.current = disabled
    if (disabled) depth.current = 0
  }, [disabled])
  const handler = useRef(onDrop)
  useEffect(() => {
    handler.current = onDrop
  }, [onDrop])

  useEffect(() => {
    const enter = (e: DragEvent): void => {
      if (!hasFiles(e.dataTransfer?.types)) return
      e.preventDefault()
      if (off.current) return
      depth.current++
      setOn(true)
    }
    const leave = (e: DragEvent): void => {
      if (!hasFiles(e.dataTransfer?.types)) return
      if (--depth.current <= 0) {
        depth.current = 0
        setOn(false)
      }
    }
    const over = (e: DragEvent): void => {
      if (!hasFiles(e.dataTransfer?.types)) return
      e.preventDefault() // allow the drop (and never let Chromium open the file)
      setOn(!off.current)
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy'
    }
    const drop = (e: DragEvent): void => {
      if (!hasFiles(e.dataTransfer?.types)) return
      e.preventDefault()
      depth.current = 0
      setOn(false)
      if (off.current) return
      if (e.dataTransfer) handler.current(readDrop(e.dataTransfer))
    }
    // Esc during a drag or a drag cancelled outside the window ends without dragleave
    // on some paths; a dragend/blur resets the overlay.
    const reset = (): void => {
      depth.current = 0
      setOn(false)
    }
    addEventListener('dragenter', enter)
    addEventListener('dragleave', leave)
    addEventListener('dragover', over)
    addEventListener('drop', drop)
    addEventListener('blur', reset)
    return () => {
      removeEventListener('dragenter', enter)
      removeEventListener('dragleave', leave)
      removeEventListener('dragover', over)
      removeEventListener('drop', drop)
      removeEventListener('blur', reset)
    }
  }, [])

  return (
    <div
      className={on && !disabled ? 'overlay on' : 'overlay'}
      data-testid="drop-overlay"
      aria-hidden={!on || disabled}
    >
      <span>
        <Upload01 className="ph" size={22} aria-hidden="true" />
        Drop files to add them as decks
      </span>
    </div>
  )
}
