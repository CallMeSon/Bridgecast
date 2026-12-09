import { useEffect, useRef, useState } from 'react'
import { ArrowDown, ArrowUp, ChevronDown, DotsVertical, Edit02, Trash01 } from './icons'
import { DECK_NAME_MAX, type SectionMeta } from '../../../shared/types'
import { errorMessage } from '../model'
import { ContextMenu } from './ui/context-menu'
import { DropdownMenuItem } from './ui/dropdown-menu'
import { InputBase } from './ui-v2/base/input/input'
import * as m from 'motion/react-m'
import { useReducedMotion } from './ui/motion-look'

export interface SectionMenuAt {
  sectionId: string
  x: number
  y: number
}

/** Right-click menu of a section; closes like the deck menu. */
export function SectionMenu({
  at,
  canUp,
  canDown,
  onRename,
  onMove,
  onRemove,
  onClose
}: {
  at: SectionMenuAt
  canUp: boolean
  canDown: boolean
  onRename(): void
  onMove(dir: -1 | 1): void
  onRemove(): void
  onClose(): void
}): React.JSX.Element {
  return (
    <ContextMenu
      at={at}
      onClose={onClose}
      returnTo={(doc) =>
        doc.querySelector<HTMLElement>(`.decks [data-section-id="${CSS.escape(at.sectionId)}"]`)
      }
      aria-label="Section menu"
      data-testid="section-menu"
    >
      <DropdownMenuItem icon={<Edit02 size={16} />} shortcut="F2" onClick={onRename}>
        Rename…
      </DropdownMenuItem>
      <DropdownMenuItem
        icon={<ArrowUp size={16} />}
        shortcut="Alt+↑"
        disabled={!canUp}
        onClick={() => onMove(-1)}
      >
        Move up
      </DropdownMenuItem>
      <DropdownMenuItem
        icon={<ArrowDown size={16} />}
        shortcut="Alt+↓"
        disabled={!canDown}
        onClick={() => onMove(1)}
      >
        Move down
      </DropdownMenuItem>
      <DropdownMenuItem icon={<Trash01 size={16} />} onClick={onRemove}>
        Remove section
      </DropdownMenuItem>
    </ContextMenu>
  )
}

/** Inline rename in place of the section row; same behaviour as the deck's RenameRow. */
export function SectionRenameRow({
  section,
  onSave,
  onDone
}: {
  section: SectionMeta
  onSave(name: string): Promise<void>
  /** `restoreFocus`: the input had focus, so the section's row button should take it. */
  onDone(restoreFocus: boolean): void
}): React.JSX.Element {
  const [value, setValue] = useState(section.name)
  const [error, setError] = useState<string | null>(null)
  const busy = useRef(false)
  // Set once the row is closing, so the blur that follows never saves again.
  const done = useRef(false)
  const input = useRef<HTMLInputElement>(null)
  const errorId = `rename-error-${section.id}`
  const finish = (restoreFocus: boolean): void => {
    done.current = true
    onDone(restoreFocus)
  }
  useEffect(() => {
    input.current?.focus()
    input.current?.select()
  }, [])
  // Enter shows a failure under the field and keeps the row open. Leaving the
  // field (blur) never traps focus: on failure the row closes, old name kept.
  const save = async (by: 'enter' | 'blur', focused: boolean): Promise<void> => {
    if (busy.current || done.current) return
    if (value.trim() === section.name) return finish(focused)
    busy.current = true
    try {
      await onSave(value)
      finish(focused)
    } catch (e) {
      if (by === 'blur') finish(focused)
      else {
        setError(errorMessage(e))
        input.current?.focus()
      }
    } finally {
      busy.current = false
    }
  }
  return (
    <div className="section rename" data-no-shortcuts data-testid="rename-section">
      <ChevronDown aria-hidden="true" className="tag" size={12} />
      <InputBase
        ref={input}
        size="sm"
        aria-label={`New name for section ${section.name}`}
        value={value}
        maxLength={DECK_NAME_MAX}
        isInvalid={!!error}
        aria-describedby={error ? errorId : undefined}
        spellCheck={false}
        onChange={(e) => {
          setValue(e.target.value)
          setError(null)
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter') void save('enter', true)
          if (e.key === 'Escape') {
            e.stopPropagation()
            finish(true)
          }
        }}
        onBlur={(e) => void save('blur', e.relatedTarget === null)}
      />
      {error && (
        <span id={errorId} className="msg" role="alert">
          {error}
        </span>
      )}
    </div>
  )
}

/**
 * A section divider in the deck list: thin row, no thumbnail. Click takes the first
 * slide of the section live. The row button and its options button are siblings.
 */
export function SectionRow({
  section,
  dragging,
  over,
  menuOpen,
  onSelect,
  onKeyDown,
  onContextMenu,
  onOptions,
  onDragStart,
  onDragEnd,
  onDragOver,
  onDragLeave,
  onDrop
}: {
  section: SectionMeta
  dragging: boolean
  over: boolean
  menuOpen: boolean
  onSelect(): void
  onKeyDown(e: React.KeyboardEvent<HTMLButtonElement>): void
  onContextMenu(e: React.MouseEvent<HTMLButtonElement>): void
  onOptions(e: React.MouseEvent<HTMLButtonElement>): void
  onDragStart(e: React.DragEvent<HTMLButtonElement>): void
  onDragEnd(): void
  onDragOver(e: React.DragEvent<HTMLButtonElement>): void
  onDragLeave(): void
  onDrop(e: React.DragEvent<HTMLButtonElement>): void
}): React.JSX.Element {
  const layout = useReducedMotion() ? false : 'position'
  return (
    <m.div layout={layout} className="deck-row section-row">
      <button
        className={'section' + (dragging ? ' dragging' : '') + (over ? ' over' : '')}
        data-section-id={section.id}
        data-testid="section-row"
        aria-label={`Section ${section.name}`}
        draggable
        title="Click to take the first slide of this section live. Drag, or press Alt+↑/↓, to reorder. F2 or right-click to rename or remove."
        onClick={onSelect}
        onKeyDown={onKeyDown}
        onContextMenu={onContextMenu}
        onDragStart={onDragStart}
        onDragEnd={onDragEnd}
        onDragOver={onDragOver}
        onDragLeave={onDragLeave}
        onDrop={onDrop}
      >
        <ChevronDown aria-hidden="true" className="tag" size={12} />
        <span className="name" title={section.name}>
          {section.name}
        </span>
      </button>
      <button
        className="deck-more"
        aria-label={`Options for section ${section.name}`}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        title="Rename or remove"
        data-testid="section-more"
        onClick={onOptions}
      >
        <DotsVertical size={16} aria-hidden="true" />
      </button>
    </m.div>
  )
}
