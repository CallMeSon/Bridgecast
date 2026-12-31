// What the operator sees of a drag: the allowed places over the dock, the chip that follows the
// pointer, and the cells moving to their new size once it lands. All of it is paint only: nothing
// here moves a panel or takes the pointer.
import type { DockviewApi, DockviewGroupPanel } from 'dockview-react'
import { motionReduced } from '../components/ui/motion-look'
import type { Place } from './places'

export const LANDING_MS = 150

export interface DragPlaces {
  /** A drag began: light the places; `label` is the chip's text. */
  start(places: Place[], label: string): void
  /** The place under the pointer, or none. */
  mark(key: string | null): void
  end(): void
  dispose(): void
}

/** `headerOf`: the key of the cell whose tab bar is under the pointer. */
export function createDragPlaces(
  host: HTMLElement,
  headerOf: (target: Node) => string | null
): DragPlaces {
  const doc = host.ownerDocument
  const win = doc.defaultView!
  const layer = doc.createElement('div')
  layer.className = 'dock-places'
  layer.setAttribute('aria-hidden', 'true')
  host.appendChild(layer)
  let label: string | null = null
  let chip: HTMLElement | null = null
  // Whether a lit place takes the drop where the pointer is now.
  let taken = false

  const end = (): void => {
    label = null
    chip?.remove()
    chip = null
    layer.replaceChildren()
    host.classList.remove('dock-dragging')
  }
  const mark = (key: string | null): void => {
    taken = false
    for (const el of layer.children) {
      const on = el.getAttribute('data-place') === key
      el.toggleAttribute('data-on', on)
      taken ||= on
    }
  }

  // Runs before dockview's own handlers: whatever they mark afterwards is the place under the pointer.
  const over = (): void => {
    layer.hidden = false
    mark(null)
  }
  // After them. A tab bar takes the drop without asking for a preview (smooth tabs). Anywhere
  // unlit refuses it, and the pointer shows the system's "not allowed".
  const settle = (e: DragEvent): void => {
    if (label === null || !e.dataTransfer) return
    if (!taken) mark(headerOf(e.target as Node))
    if (!taken) e.dataTransfer.dropEffect = 'none'
  }
  // No related target: the drag left the window.
  const leave = (e: DragEvent): void => {
    if (!e.relatedTarget) layer.hidden = true
  }
  // A moved tab leaves the page, and with it its dragend: the drop ends the drag too.
  const dropped = (): void => queueMicrotask(end)
  // The last resort, and the end of a touch drag: a pointer with nothing pressed drags nothing.
  const moved = (e: PointerEvent): void => {
    if (label !== null && e.buttons === 0) end()
  }
  // A mouse drag cancels its own pointer as it starts; a cancelled touch is a drag given up.
  const cancelled = (e: PointerEvent): void => {
    if (e.pointerType === 'touch') end()
  }
  // After dockview's own dragstart on the tab, which sets a copy of the tab as the image: the
  // last image set is the one Windows draws.
  const dragStart = (e: DragEvent): void => {
    if (label === null || !e.dataTransfer) return
    chip?.remove()
    chip = doc.createElement('div')
    chip.className = 'dock-chip'
    chip.textContent = label
    doc.body.appendChild(chip)
    e.dataTransfer.setDragImage(chip, 12, 12)
  }

  win.addEventListener('dragover', over, true)
  win.addEventListener('dragover', settle)
  win.addEventListener('dragleave', leave, true)
  win.addEventListener('drop', dropped, true)
  win.addEventListener('dragend', end, true)
  win.addEventListener('pointerup', end, true)
  win.addEventListener('pointercancel', cancelled, true)
  win.addEventListener('pointermove', moved, true)
  host.addEventListener('dragstart', dragStart)

  return {
    start: (places, text) => {
      end()
      label = text
      layer.hidden = false
      host.classList.add('dock-dragging')
      for (const p of places) {
        const el = doc.createElement('div')
        el.setAttribute('data-place', p.key)
        el.toggleAttribute('data-inside', p.inside)
        Object.assign(el.style, {
          left: `${p.x}px`,
          top: `${p.y}px`,
          width: `${p.w}px`,
          height: `${p.h}px`
        })
        layer.appendChild(el)
      }
    },
    mark,
    end,
    dispose: () => {
      end()
      win.removeEventListener('dragover', over, true)
      win.removeEventListener('dragover', settle)
      win.removeEventListener('dragleave', leave, true)
      win.removeEventListener('drop', dropped, true)
      win.removeEventListener('dragend', end, true)
      win.removeEventListener('pointerup', end, true)
      win.removeEventListener('pointercancel', cancelled, true)
      win.removeEventListener('pointermove', moved, true)
      host.removeEventListener('dragstart', dragStart)
      layer.remove()
    }
  }
}

/**
 * Notes where every cell is before a drop and returns what moves them from there to their new
 * places. The Program's cell is left alone: it jumps once, so the picture stays calm.
 */
export function holdCells(api: DockviewApi, host: HTMLElement): () => void {
  const contentOf = (group: DockviewGroupPanel): DOMRect =>
    group.element.querySelector('.dv-content-container')!.getBoundingClientRect()
  const inGrid = (): DockviewGroupPanel[] =>
    api.groups.filter((g) => g.api.location.type === 'grid' && g.api.isVisible)
  // By cell and by each panel in it: a cell the drop makes starts where its panel was.
  const was = new Map<string, { cell: DOMRect; content: DOMRect }>()
  for (const group of inGrid()) {
    const box = { cell: group.element.getBoundingClientRect(), content: contentOf(group) }
    was.set(group.id, box)
    group.panels.forEach((p) => was.set(p.id, box))
  }
  const move = (): void => {
    host.classList.add('dock-landing')
    setTimeout(() => host.classList.remove('dock-landing'), LANDING_MS)
    const timing = { duration: LANDING_MS, easing: 'ease-out' }
    for (const group of inGrid()) {
      // The panel's content is not inside its cell: dockview lays it over the dock.
      const content = group.activePanel?.view.content.element.closest<HTMLElement>(
        '.dv-render-overlay'
      )
      if (group.panels.some((p) => p.id === 'program')) {
        // Whatever moves passes under the picture, never over it.
        content?.animate([{ zIndex: 1 }, { zIndex: 1 }], LANDING_MS)
        continue
      }
      const old = was.get(group.id) ?? was.get(group.activePanel?.id ?? '')
      if (!old) continue
      const now = group.element.getBoundingClientRect()
      const [dx, dy] = [old.cell.x - now.x, old.cell.y - now.y]
      const [dw, dh] = [old.cell.width - now.width, old.cell.height - now.height]
      if ([dx, dy, dw, dh].every((d) => Math.abs(d) < 1)) continue
      const place = (r: DOMRect): Record<'left' | 'top' | 'width' | 'height', string> => {
        const from = content!.offsetParent!.getBoundingClientRect()
        return {
          left: `${r.x - from.x}px`,
          top: `${r.y - from.y}px`,
          width: `${r.width}px`,
          height: `${r.height}px`
        }
      }
      const target = content && place(contentOf(group))
      group.element.animate(
        [
          {
            transform: `translate(${dx}px, ${dy}px)`,
            width: `${now.width + dw}px`,
            height: `${now.height + dh}px`
          },
          { transform: 'translate(0, 0)', width: `${now.width}px`, height: `${now.height}px` }
        ],
        timing
      )
      if (!content || !target) continue
      // dockview measures the cell again while it moves and would leave the content there: the
      // animation hides that, and its end writes the real place.
      content.animate([place(old.content), target], timing).onfinish = () => {
        if (group.element.isConnected) Object.assign(content.style, place(contentOf(group)))
      }
    }
  }
  return () => {
    // In the frame of the new layout, after dockview has placed the panel contents (it asks for
    // that frame in the drop's own task) and before the screen is painted.
    if (!motionReduced()) setTimeout(() => requestAnimationFrame(move))
  }
}
