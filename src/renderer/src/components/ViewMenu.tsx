import { useId, useRef, useState } from 'react'
import { ChevronDown, LayoutAlt01, RefreshCcw01 } from './icons'
import { PANELS, type PanelId } from '../dock/panels'
import { NEWER } from '../dock/saved-layouts'
import type { Timeline } from '../dock/templates'
import { Button } from './ui-v2/base/buttons/button'
import { Checkbox } from './ui-v2/base/checkbox/checkbox'
import { RadioButton, RadioGroup } from './ui-v2/base/radio-buttons/radio-buttons'
import { Select } from './ui-v2/base/select/select'
import { Dialog, DialogContent, DialogTitle } from './ui-v2/bridgecast/dialog'
import { HEADER_ICON, headerPress, headerPressStart } from './ui-v2/bridgecast/header-press'
import { MenuItem, MenuList, MenuShell } from './ui-v2/bridgecast/menu'
import { cx } from './ui-v2/cx'
import { ButtonWithTooltip } from './ui-v2/button-with-tooltip'
import { LayoutDialog } from './LayoutDialog'

export interface LayoutItem {
  id: string
  name: string
  kind: 'preset' | 'saved'
  broken: boolean
}

/** One slot of the screen as fractions of the dock area. */
export interface PreviewSlot {
  groupId: string
  views: string[]
  x: number
  y: number
  w: number
  h: number
}

export interface ViewMenuProps {
  layouts: { items: LayoutItem[]; activeId: string; modified: boolean; readOnly: boolean }
  /** Choosing a layout (the caller asks about unsaved changes first). */
  onSwitch(id: string): void
  onSaveAs(): void
  onSaveChanges(): void
  onRename(): void
  /** A broken layout also lands here: it can only be deleted. */
  onDelete(id: string): void
  /** Panels now on screen. */
  open: ReadonlySet<PanelId>
  /** Shows a closed panel or closes an open one. */
  onTogglePanel(id: PanelId, on: boolean): void
  slots: PreviewSlot[]
  /** Where the timeline is; null: there is none. */
  timeline: Timeline | null
  onTimeline(to: Timeline): void
  /** The layout the screen started from, with "(modified)" when it moved away (tooltip). */
  sourceName: string
  /** Puts the layout it started from back (after the confirm). */
  onReset(): void
  /** The dialog opens (the screen is remembered) and closes with Cancel (it is put back). */
  onOpen(): void
  onCancel(): void
}

const titleOf = (id: string): string => PANELS.find((p) => p.id === id)?.title ?? id
const percent = (v: number): string => `${v * 100}%`

function Preview({ slots }: { slots: PreviewSlot[] }): React.JSX.Element {
  return (
    <div
      className="relative h-56 w-full rounded-lg border border-dashed border-primary"
      data-testid="layout-preview"
      role="img"
      aria-label={`Layout preview: ${slots.map((s) => s.views.map(titleOf).join(', ') || 'Empty').join('; ')}`}
    >
      {slots.map((s) => (
        <div
          // A new key for a changed slot, so a changed template fades in.
          key={[s.groupId, s.x, s.y, s.w, s.h, ...s.views].join()}
          className="absolute p-0.5 ease-out animate-in fade-in-0"
          style={{
            left: percent(s.x),
            top: percent(s.y),
            width: percent(s.w),
            height: percent(s.h)
          }}
        >
          <div
            className="flex size-full items-center justify-center overflow-hidden rounded-md border border-secondary bg-secondary px-1 text-center text-xs font-medium text-secondary"
            data-slot-views={s.views.join(' ')}
          >
            {s.views.map(titleOf).join(' · ') || 'Empty'}
          </div>
        </div>
      ))}
    </div>
  )
}

/**
 * Header chip: opens the Layout dialog. Changes apply at once; Cancel puts back the screen from
 * when it opened. It never touches the Program, HOLD, what is on air or sound.
 */
export function ViewMenu(p: ViewMenuProps): React.JSX.Element {
  const [open, setOpen] = useState(false)
  const [manage, setManage] = useState(false)
  const [resetting, setResetting] = useState(false)
  const manageRef = useRef<HTMLDivElement>(null)
  const panelsId = useId()
  const active = p.layouts.items.find((l) => l.id === p.layouts.activeId)
  const saved = active?.kind === 'saved'
  const newer = p.layouts.readOnly ? NEWER : undefined

  const done = (): void => setOpen(false)
  const cancel = (): void => {
    p.onCancel()
    setOpen(false)
  }

  return (
    <>
      <ButtonWithTooltip
        size="sm"
        color="tertiary"
        iconLeading={LayoutAlt01}
        className={cx(HEADER_ICON, 'size-9 p-0 hover:bg-secondary_hover')}
        data-testid="view-chip"
        aria-label="Layout"
        // React Aria drops `aria-description` from a button's props, so it is set on the element.
        ref={(el) => el?.setAttribute('aria-description', `View: ${p.sourceName}`)}
        aria-haspopup="dialog"
        aria-expanded={open}
        tooltip="Layout"
        tooltipDescription={`View: ${p.sourceName}`}
        tooltipPlacement="bottom"
        onPressStart={headerPressStart}
        onPress={headerPress(() => {
          p.onOpen()
          setOpen(true)
        })}
      />
      <Dialog
        open={open}
        onOpenChange={(_, reason) => {
          // A stray click on the scrim neither keeps nor throws away what was just arranged.
          if (reason === 'outside') return
          if (reason === 'window') done()
          else cancel()
        }}
      >
        <DialogContent className="max-w-xl" data-testid="view-menu">
          <div className="flex min-h-0 flex-col gap-4 overflow-y-auto p-6">
            <DialogTitle>Layout</DialogTitle>
            <div className="flex items-end gap-2">
              <Select
                aria-label="Layout"
                data-testid="layout-select"
                className="min-w-0 flex-1"
                size="sm"
                selectedKey={p.layouts.activeId}
                onSelectionChange={(key) => p.onSwitch(String(key))}
                items={p.layouts.items.map((l) => ({
                  id: l.id,
                  label:
                    l.name +
                    (l.broken ? ' (broken)' : '') +
                    (l.id === p.layouts.activeId && p.layouts.modified ? ' (modified)' : '')
                }))}
              >
                {(item) => (
                  <Select.Item id={item.id} data-layout={item.id}>
                    {item.label}
                  </Select.Item>
                )}
              </Select>
              <Button
                color="secondary"
                size="sm"
                data-testid="layout-save-as"
                isDisabled={p.layouts.readOnly}
                onPress={p.onSaveAs}
              >
                Save as…
              </Button>
              <div ref={manageRef}>
                <Button
                  color="secondary"
                  size="sm"
                  iconTrailing={ChevronDown}
                  data-testid="layout-manage"
                  aria-haspopup="menu"
                  aria-expanded={manage}
                  onPress={() => setManage(!manage)}
                >
                  Manage
                </Button>
              </div>
              {manage && (
                <MenuShell anchorRef={manageRef} onClose={() => setManage(false)}>
                  <MenuList
                    aria-label="Manage layout"
                    data-testid="layout-manage-menu"
                    onClose={() => setManage(false)}
                  >
                    {(
                      [
                        ['Save changes', !saved || !p.layouts.modified, p.onSaveChanges],
                        ['Rename...', !saved, p.onRename],
                        ['Delete...', !saved, () => p.onDelete(p.layouts.activeId)]
                      ] as const
                    ).map(([label, off, run]) => (
                      <MenuItem
                        key={label}
                        disabled={off || p.layouts.readOnly}
                        title={newer}
                        label={label}
                        onAction={run}
                      />
                    ))}
                  </MenuList>
                </MenuShell>
              )}
            </div>
            {newer && <p className="text-sm text-tertiary">{newer}</p>}
            <Preview slots={p.slots} />
            <RadioGroup
              aria-label="Timeline"
              className="flex-row items-center gap-4"
              value={p.timeline}
              onChange={(v) => p.onTimeline(v as Timeline)}
            >
              <span className="text-sm font-semibold text-secondary">Timeline</span>
              <RadioButton value="under" label="Under Program" data-testid="timeline-under" />
              <RadioButton value="full" label="Full width" data-testid="timeline-full" />
            </RadioGroup>
            <span id={panelsId} className="text-sm font-semibold text-secondary">
              Panels
            </span>
            <div className="-mt-2 grid grid-cols-3 gap-2" role="group" aria-labelledby={panelsId}>
              {PANELS.filter((x) => !x.locked).map(({ id, title }) => (
                <Checkbox
                  key={id}
                  data-panel={id}
                  label={title}
                  isSelected={p.open.has(id)}
                  onChange={(on) => p.onTogglePanel(id, on)}
                />
              ))}
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-3 border-t border-secondary px-6 py-4">
            <Button
              color="tertiary"
              size="sm"
              iconLeading={RefreshCcw01}
              data-testid="view-reset"
              onPress={() => setResetting(true)}
            >
              Reset layout
            </Button>
            <div className="flex gap-3">
              <Button color="secondary" size="sm" data-testid="layout-cancel" onPress={cancel}>
                Cancel
              </Button>
              <Button color="primary" size="sm" data-testid="layout-done" onPress={done}>
                Done
              </Button>
            </div>
          </div>
        </DialogContent>
      </Dialog>
      {resetting && (
        <LayoutDialog
          kind="confirm"
          title="Reset layout"
          message="Reset the layout? Pop-out windows close and panels return to where this layout puts them."
          confirmLabel="Reset"
          onConfirm={() => {
            p.onReset()
            setResetting(false)
          }}
          onCancel={() => setResetting(false)}
        />
      )}
    </>
  )
}
