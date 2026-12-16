import { type DragEvent, type ReactElement } from 'react'
import { DotsHorizontal, Eye, EyeOff, Image01, Trash01, Upload01, XClose } from '../../icons'
import { Button } from '../base/buttons/button'
import { Dropdown } from '../base/dropdown/dropdown'
import { Tooltip } from '../base/tooltip/tooltip'
import { cx } from '../cx'
import { StatusBadge } from '../status-badge'

export interface KvUploadBlockProps {
  /** Key visual file name when set (e.g. "welcome-screen.png"). Omit for empty state. */
  fileName?: string
  imageUrl?: string
  /** Whether the Key visual is currently live on air (shows the KV badge). */
  isOnAir?: boolean
  /** Visual drag-over highlight on the empty drop zone. */
  isDragOver?: boolean
  /** Read-only: the choose button, the menu and the remove button do nothing. */
  isDisabled?: boolean
  /** Density matches the enclosing Decks panel (`standard` or `compact`). */
  density?: 'standard' | 'compact'
  /** `row` = one line (icon or 16:9 thumb, label, action) for a short Decks panel. */
  layout?: 'full' | 'row'
  /** Called when the operator clicks the empty drop zone to choose an image. */
  onChoose?: () => void
  /** Called when a file is dropped onto the empty drop zone. */
  onDropFiles?: (files: FileList) => void
  /** Called when drag enters/leaves the empty drop zone. */
  onDragOverChange?: (isOver: boolean) => void
  /** Called from the "…" menu -> Replace image… */
  onReplace?: () => void
  /** Called from the "…" menu -> Show on air / Hide from air (K). */
  onToggleOnAir?: () => void
  /** Called from the "…" menu -> Remove image and from the row's remove button. */
  onRemove?: () => void
  className?: string
}

/**
 * Key visual (KV) upload and preview block pinned at the bottom of the Decks panel.
 * Supports empty (upload prompt + drag-over), filled (16:9 thumbnail + filename + "…" menu
 * with Replace / Show on air (K) / Remove image) and on-air (KV StatusBadge) states.
 */
export function KvUploadBlock({
  fileName,
  imageUrl,
  isOnAir = false,
  isDragOver = false,
  isDisabled = false,
  density = 'standard',
  layout = 'full',
  onChoose,
  onDropFiles,
  onDragOverChange,
  onReplace,
  onToggleOnAir,
  onRemove,
  className
}: KvUploadBlockProps): ReactElement {
  const isCompact = density === 'compact'
  const isFilled = Boolean(fileName || imageUrl)
  const isRow = layout === 'row'

  const handleDragOver = (event: DragEvent<HTMLButtonElement>): void => {
    if (isDisabled) return
    event.preventDefault()
    onDragOverChange?.(true)
  }

  const handleDragLeave = (event: DragEvent<HTMLButtonElement>): void => {
    event.preventDefault()
    onDragOverChange?.(false)
  }

  const handleDrop = (event: DragEvent<HTMLButtonElement>): void => {
    if (isDisabled) return
    event.preventDefault()
    onDragOverChange?.(false)
    if (event.dataTransfer.files.length > 0) {
      onDropFiles?.(event.dataTransfer.files)
    }
  }

  return (
    <div
      data-kv-state={isFilled ? (isOnAir ? 'on-air' : 'filled') : isDragOver ? 'drag' : 'empty'}
      className={cx(
        'flex shrink-0 flex-col gap-1 border-t border-secondary',
        isRow ? 'py-2' : 'pt-2 pb-3',
        isCompact ? 'px-3' : 'px-4',
        className
      )}
    >
      {!isRow && (
        <div className="flex h-5 items-center">
          <span className="text-xs font-semibold text-tertiary">Key visual</span>
        </div>
      )}

      {!isFilled && isRow ? (
        <button
          type="button"
          title="Choose an image. K shows it on the Program."
          disabled={isDisabled}
          onClick={onChoose}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={cx(
            'flex h-10 w-full cursor-pointer items-center gap-2 rounded-lg border border-dashed px-2 text-left transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-50',
            isDragOver
              ? 'border-brand bg-brand-solid/5'
              : 'border-secondary bg-bg-secondary hover:bg-secondary_hover'
          )}
        >
          <Image01 aria-hidden="true" className="size-5 flex-none text-fg-secondary" />
          <span className="min-w-0 flex-1 truncate text-sm font-semibold text-primary">
            No key visual yet
          </span>
          <span className="flex-none text-xs font-semibold text-secondary">Add image</span>
        </button>
      ) : !isFilled ? (
        <button
          type="button"
          title="Choose an image. K shows it on the Program."
          disabled={isDisabled}
          onClick={onChoose}
          onDragOver={handleDragOver}
          onDragLeave={handleDragLeave}
          onDrop={handleDrop}
          className={cx(
            'flex w-full cursor-pointer flex-col items-center gap-0.5 rounded-lg border-2 border-dashed text-center transition-colors outline-none focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-50',
            isCompact ? 'p-3' : 'p-4',
            isDragOver
              ? 'border-brand bg-brand-solid/5'
              : 'border-secondary bg-bg-secondary hover:bg-secondary_hover'
          )}
        >
          <span
            className={cx(
              'mb-1.5 inline-flex items-center justify-center rounded-full bg-bg-primary text-fg-secondary shadow-xs ring-1 ring-secondary ring-inset',
              isCompact ? 'size-8' : 'size-10'
            )}
          >
            <Image01 aria-hidden="true" className="size-5" />
          </span>
          <span className="text-sm font-semibold text-primary">No key visual yet</span>
          <span className="text-xs text-secondary">
            {isCompact ? 'PNG, JPG or WebP · K shows it' : 'Click to choose or drop an image here'}
          </span>
          {!isCompact && <span className="text-xs text-tertiary">PNG, JPG or WebP · K shows it</span>}
        </button>
      ) : (
        <div className={isRow ? 'flex items-center gap-2' : 'flex flex-col gap-1.5'}>
          <div
            data-testid="kv-thumb"
            data-empty={!imageUrl}
            className={cx(
              'relative aspect-video overflow-hidden rounded-lg bg-primary-solid',
              isRow ? 'w-16 flex-none' : 'w-full',
              isOnAir
                ? 'ring-2 ring-brand-solid ring-inset'
                : 'ring-1 ring-secondary_alt ring-inset'
            )}
          >
            {imageUrl ? (
              <img
                src={imageUrl}
                alt={fileName ?? 'Key visual'}
                className="size-full object-contain"
              />
            ) : (
              <div className="flex size-full items-center justify-center">
                <Image01 aria-hidden="true" className="size-6 text-white/60" />
              </div>
            )}
          </div>

          <div className={cx('flex h-8 min-w-0 items-center gap-1', isRow && 'flex-1')}>
            <span className="min-w-0 flex-1 truncate text-xs text-secondary" title={fileName}>
              {fileName ?? 'Key visual'}
            </span>

            {isOnAir && <StatusBadge status="kv" size="sm" />}

            <button
              type="button"
              aria-label="Remove key visual"
              title="Remove key visual"
              disabled={isDisabled}
              onClick={onRemove}
              className="flex size-6 flex-none items-center justify-center rounded-md text-fg-quaternary outline-none hover:bg-primary_hover hover:text-fg-quaternary_hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand disabled:cursor-not-allowed disabled:opacity-50"
            >
              <XClose aria-hidden="true" className="size-4" />
            </button>

            <Dropdown.Root>
              <Tooltip title="Key visual options" placement="top">
                <Button
                  size="xs"
                  color="tertiary"
                  iconLeading={DotsHorizontal}
                  aria-label="Key visual options"
                  isDisabled={isDisabled}
                  className="-mr-1"
                />
              </Tooltip>
              <Dropdown.Popover placement="top end" className="w-52">
                <Dropdown.Menu
                  aria-label="Key visual options"
                  onAction={(key) => {
                    if (key === 'replace') onReplace?.()
                    else if (key === 'toggle-air') onToggleOnAir?.()
                    else if (key === 'remove') onRemove?.()
                  }}
                >
                  <Dropdown.Item id="replace" icon={Upload01} label="Replace image…" />
                  <Dropdown.Item
                    id="toggle-air"
                    icon={isOnAir ? EyeOff : Eye}
                    label={isOnAir ? 'Hide from air' : 'Show on air'}
                    addon="K"
                  />
                  <Dropdown.Separator />
                  <Dropdown.Item id="remove" icon={Trash01} textValue="Remove image">
                    <span className="text-error-primary">Remove image</span>
                  </Dropdown.Item>
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown.Root>
          </div>
        </div>
      )}
    </div>
  )
}
