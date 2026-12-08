import type { ReactElement, ReactNode } from 'react'
import {
  DotsHorizontal,
  Globe01,
  LayoutGrid01,
  List,
  Plus,
  PresentationChart01,
  RefreshCcw01,
  Upload01,
  XClose,
  ZoomIn,
  ZoomOut
} from '../components/icons'
import { ButtonGroup, ButtonGroupItem } from '../components/ui-v2/base/button-group/button-group'
import { Button } from '../components/ui-v2/base/buttons/button'
import { Toggle } from '../components/ui-v2/base/toggle/toggle'
import { AutosaveStatus, DialogFooter } from '../components/ui-v2/patterns/dialog-footer'
import { PanelSection } from '../components/ui-v2/patterns/panel-section'
import { SettingsRow } from '../components/ui-v2/patterns/settings-row'
import { ToolbarRow } from '../components/ui-v2/patterns/toolbar-row'
import { StatusBadge } from '../components/ui-v2/status-badge'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

const noop = (): void => undefined

function DeckRow({
  name,
  meta,
  badge
}: {
  name: string
  meta: string
  badge?: ReactNode
}): ReactElement {
  return (
    <div className="flex items-center gap-3 px-1 py-1.5">
      <div className="flex size-8 flex-none items-center justify-center rounded-md bg-secondary text-tertiary">
        <PresentationChart01 className="size-4" aria-hidden="true" />
      </div>
      <div className="flex min-w-0 flex-1 flex-col">
        <span className="truncate text-sm font-medium text-primary">{name}</span>
        <span className="truncate text-xs text-tertiary">{meta}</span>
      </div>
      {badge}
    </div>
  )
}

function MockPanel({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="flex w-full max-w-xl flex-col overflow-hidden rounded-xl bg-bg-primary shadow-xs ring-1 ring-secondary_alt">
      {children}
    </div>
  )
}

export function PatternsSection(): ReactElement {
  return (
    <GallerySectionCard
      id="patterns"
      title="Patterns"
      subtitle="components/ui-v2/patterns: PanelSection, SettingsRow, ToolbarRow, DialogFooter + AutosaveStatus. Compositions on the Untitled parts; no screen styles itself."
    >
      <div data-gallery-pattern="panel-section" className="flex w-full flex-col gap-5">
        <GallerySpecimen label="PanelSection: titled sections inside a dock panel, standard density">
          <MockPanel>
            <PanelSection
              title="Key visual"
              actions={
                <>
                  <ToolbarRow.IconButton label="Key visual options" icon={DotsHorizontal} />
                  <ToolbarRow.IconButton label="Remove key visual" icon={XClose} />
                </>
              }
            >
              <div className="flex items-center gap-3">
                <div className="flex aspect-video w-40 flex-none flex-col justify-end rounded-lg bg-brand-secondary p-3 ring-1 ring-secondary_alt ring-inset">
                  <span className="text-sm font-bold text-brand-primary">
                    Annual Leadership Summit
                  </span>
                </div>
                <span className="min-w-0 flex-1 truncate text-xs text-secondary">
                  welcome-screen.png
                </span>
              </div>
            </PanelSection>

            <PanelSection
              title="Decks"
              count={3}
              divider
              actions={<ToolbarRow.IconButton label="Add files" icon={Plus} />}
            >
              <div className="flex flex-col">
                <DeckRow
                  name="Opening keynote"
                  meta="24 slides · Native"
                  badge={<StatusBadge status="live" />}
                />
                <DeckRow name="Sponsor loop" meta="12 slides · Video" />
                <DeckRow name="Live poll" meta="Web page" badge={<StatusBadge status="ready" />} />
              </div>
            </PanelSection>
          </MockPanel>
        </GallerySpecimen>

        <GallerySpecimen label="PanelSection: compact density">
          <MockPanel>
            <PanelSection title="Speaker notes" density="compact" divider>
              <p className="m-0 text-sm text-secondary">
                Welcome everyone; the slides advance on Space.
              </p>
            </PanelSection>
          </MockPanel>
        </GallerySpecimen>
      </div>

      <hr className="h-px w-full border-0 bg-border-secondary" />

      <div data-gallery-pattern="settings-row" className="flex w-full flex-col gap-5">
        <GallerySpecimen label="SettingsRow: Settings > Appearance, inline and stacked, disabled">
          <div className="flex w-full max-w-xl flex-col gap-4 rounded-xl bg-bg-primary p-6 shadow-xs ring-1 ring-secondary_alt">
            <SettingsRow label="Theme" description="Auto follows Windows.">
              <ButtonGroup
                size="sm"
                aria-label="Theme"
                defaultSelectedKeys={['auto']}
                disallowEmptySelection
              >
                <ButtonGroupItem id="auto">Auto</ButtonGroupItem>
                <ButtonGroupItem id="light">Light</ButtonGroupItem>
                <ButtonGroupItem id="dark">Dark</ButtonGroupItem>
              </ButtonGroup>
            </SettingsRow>

            <SettingsRow
              label="Panel style"
              description="Rounded panels with gaps, or square panels edge to edge."
            >
              <ButtonGroup
                size="sm"
                aria-label="Panel style"
                defaultSelectedKeys={['rounded']}
                disallowEmptySelection
              >
                <ButtonGroupItem id="rounded">Rounded</ButtonGroupItem>
                <ButtonGroupItem id="square">Square</ButtonGroupItem>
              </ButtonGroup>
            </SettingsRow>

            <SettingsRow label="Reduce motion" description="Turns off small interface animations.">
              <Toggle size="sm" aria-label="Reduce motion" />
            </SettingsRow>

            <SettingsRow label="Canvas" description="1920×1080 (default)" isDisabled>
              <Button size="sm" color="secondary" isDisabled>
                Change
              </Button>
            </SettingsRow>

            <SettingsRow label="Save imported PowerPoint files as" layout="stacked">
              <ButtonGroup
                size="sm"
                aria-label="Save imported PowerPoint files as"
                defaultSelectedKeys={['libreoffice']}
                disallowEmptySelection
                className="w-full"
              >
                <ButtonGroupItem id="libreoffice" className="flex-1 justify-center">
                  LibreOffice (.odp)
                </ButtonGroupItem>
                <ButtonGroupItem id="as-imported" className="flex-1 justify-center">
                  As imported
                </ButtonGroupItem>
              </ButtonGroup>
            </SettingsRow>
          </div>
        </GallerySpecimen>
      </div>

      <hr className="h-px w-full border-0 bg-border-secondary" />

      <div data-gallery-pattern="toolbar-row" className="flex w-full flex-col gap-5">
        <GallerySpecimen label="ToolbarRow: Decks toolbar (left meta, right controls, divider)">
          <MockPanel>
            <ToolbarRow label="Decks toolbar">
              <ToolbarRow.Group>
                <span className="truncate text-xs text-tertiary tabular-nums">
                  3 decks · 37 slides
                </span>
              </ToolbarRow.Group>
              <ToolbarRow.Group align="end">
                <ButtonGroup
                  size="sm"
                  aria-label="Deck view"
                  defaultSelectedKeys={['list']}
                  disallowEmptySelection
                >
                  <ButtonGroupItem id="list" iconLeading={List} aria-label="List view" />
                  <ButtonGroupItem id="grid" iconLeading={LayoutGrid01} aria-label="Grid view" />
                </ButtonGroup>
                <ToolbarRow.Divider />
                <ToolbarRow.IconButton label="Add files" icon={Upload01} />
                <ToolbarRow.IconButton label="Add web page" icon={Globe01} />
                <ToolbarRow.IconButton label="Deck options" icon={DotsHorizontal} isDisabled />
              </ToolbarRow.Group>
            </ToolbarRow>
            <ToolbarRow label="Slide strip toolbar" className="border-t border-secondary">
              <ToolbarRow.Group>
                <span className="text-xs text-tertiary tabular-nums">24 slides</span>
              </ToolbarRow.Group>
              <ToolbarRow.Group align="end">
                <ToolbarRow.IconButton label="Zoom out" icon={ZoomOut} />
                <ToolbarRow.IconButton label="Zoom in" icon={ZoomIn} />
              </ToolbarRow.Group>
            </ToolbarRow>
          </MockPanel>
        </GallerySpecimen>
      </div>

      <hr className="h-px w-full border-0 bg-border-secondary" />

      <div data-gallery-pattern="dialog-footer" className="flex w-full flex-col gap-5">
        <GallerySpecimen label="DialogFooter: Save + Cancel with a destructive left action">
          <div className="flex w-full max-w-xl flex-col overflow-hidden rounded-2xl bg-bg-primary shadow-xl ring-1 ring-secondary_alt">
            <div className="flex flex-col gap-4 px-6 py-5">
              <div className="flex items-center justify-between gap-4">
                <h3 className="m-0 text-lg font-semibold text-primary">Settings</h3>
                <Button size="sm" color="secondary" iconLeading={XClose} aria-label="Close">
                  Close
                </Button>
              </div>
              <SettingsRow label="Theme" description="Auto follows Windows.">
                <ButtonGroup
                  size="sm"
                  aria-label="Theme"
                  defaultSelectedKeys={['auto']}
                  disallowEmptySelection
                >
                  <ButtonGroupItem id="auto">Auto</ButtonGroupItem>
                  <ButtonGroupItem id="light">Light</ButtonGroupItem>
                  <ButtonGroupItem id="dark">Dark</ButtonGroupItem>
                </ButtonGroup>
              </SettingsRow>
              <SettingsRow
                label="Reduce motion"
                description="Turns off small interface animations."
              >
                <Toggle size="sm" aria-label="Reduce motion" />
              </SettingsRow>
            </div>
            <DialogFooter
              destructiveAction={
                <Button size="md" color="tertiary-destructive" iconLeading={RefreshCcw01}>
                  Reset to defaults
                </Button>
              }
              onCancel={noop}
              onSave={noop}
            />
          </div>
        </GallerySpecimen>

        <GallerySpecimen label="DialogFooter: saving (loading) and saved states">
          <div className="flex w-full max-w-xl flex-col gap-4">
            <div className="flex flex-col overflow-hidden rounded-2xl bg-bg-primary shadow-xl ring-1 ring-secondary_alt">
              <div className="flex flex-col gap-1 px-6 py-4">
                <span className="text-sm font-medium text-secondary">
                  Saving the new canvas size
                </span>
                <span className="text-xs text-tertiary">1920×1080 to 2560×1440</span>
              </div>
              <DialogFooter isSaving onCancel={noop} onSave={noop} />
            </div>
            <div className="flex flex-col overflow-hidden rounded-2xl bg-bg-primary shadow-xl ring-1 ring-secondary_alt">
              <div className="flex flex-col gap-1 px-6 py-4">
                <span className="text-sm font-medium text-secondary">Canvas size saved</span>
                <span className="text-xs text-tertiary">
                  Applies to this event from its next take.
                </span>
              </div>
              <DialogFooter isSaved onCancel={noop} onSave={noop} />
            </div>
          </div>
        </GallerySpecimen>

        <GallerySpecimen label="AutosaveStatus: visible Saved state for autosave forms">
          <div className="flex flex-wrap items-center gap-6 rounded-xl bg-bg-primary px-4 py-3 ring-1 ring-secondary_alt">
            <AutosaveStatus state="saving" />
            <AutosaveStatus state="saved" />
          </div>
        </GallerySpecimen>
      </div>
    </GallerySectionCard>
  )
}
