import {
  Broadcast,
  CheckCircle,
  Gear,
  Note,
  Pause,
  Plus,
  Power,
  SlidersHorizontal,
  SpeakerHigh,
  Square,
  Stack,
  UploadSimple,
  WarningCircle
} from '@phosphor-icons/react'
import { type ReactElement, type ReactNode } from 'react'
import { Button } from '../components/ui-v2/button'
import { EmptyState } from '../components/ui-v2/empty-state'
import {
  FeaturedIcon,
  type FeaturedIconColor,
  type FeaturedIconSize
} from '../components/ui-v2/featured-icon'
import {
  Dialog,
  DialogTrigger,
  Modal,
  ModalFooter,
  ModalHeader,
  ModalOverlay,
  ModalPanel,
  ModalScrim
} from '../components/ui-v2/modal'
import { Notification } from '../components/ui-v2/notification'
import { ProgressBar } from '../components/ui-v2/progress-bar'
import { Tabs } from '../components/ui-v2/tabs'
import { TooltipSurface } from '../components/ui-v2/tooltip'

function SectionCard({
  id,
  title,
  subtitle,
  children
}: {
  id: string
  title: string
  subtitle: string
  children: ReactNode
}): ReactElement {
  return (
    <section
      data-gallery-section={id}
      className="flex flex-col gap-5 rounded-[12px] bg-primary_alt p-6 shadow-xs ring-1 ring-secondary_alt ring-inset"
    >
      <div className="flex flex-col gap-0.5">
        <h2 className="m-0 text-lg font-semibold text-primary">{title}</h2>
        <p className="m-0 text-sm text-tertiary">{subtitle}</p>
      </div>
      {children}
    </section>
  )
}

function Specimen({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <div className="flex flex-col items-start gap-2">
      {children}
      <span className="text-xs font-medium text-tertiary">{label}</span>
    </div>
  )
}

const FEATURED_ICON_COLORS: readonly {
  color: FeaturedIconColor
  iconLight: typeof Broadcast
  iconDark: typeof Broadcast
}[] = [
  { color: 'brand', iconLight: Broadcast, iconDark: Broadcast },
  { color: 'gray', iconLight: Square, iconDark: Square },
  { color: 'error', iconLight: WarningCircle, iconDark: Power },
  { color: 'warning', iconLight: Pause, iconDark: Pause },
  { color: 'success', iconLight: CheckCircle, iconDark: CheckCircle }
]

const FEATURED_ICON_SIZES: readonly FeaturedIconSize[] = ['sm', 'md', 'lg', 'xl']

export function TabsSection(): ReactElement {
  return (
    <SectionCard
      id="tabs"
      title="Tabs"
      subtitle="components/ui-v2/tabs.tsx. Types button-brand, button-border (segmented) and underline, with icons and count badges."
    >
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-center gap-9">
          <Specimen label="Brand (default, selected Recent)">
            <Tabs defaultSelectedKey="recent" className="w-auto">
              <Tabs.List type="button-brand" aria-label="Events filter">
                <Tabs.Item id="recent" badge={6}>
                  Recent
                </Tabs.Item>
                <Tabs.Item id="all" badge={24}>
                  All
                </Tabs.Item>
                <Tabs.Item id="archive">Archive</Tabs.Item>
              </Tabs.List>
            </Tabs>
          </Specimen>

          <Specimen label="Hover on All">
            <Tabs defaultSelectedKey="recent" className="w-auto">
              <Tabs.List type="button-brand" aria-label="Events hover">
                <Tabs.Item id="recent">Recent</Tabs.Item>
                <Tabs.Item id="all" data-force-hover="">
                  All
                </Tabs.Item>
                <Tabs.Item id="archive">Archive</Tabs.Item>
              </Tabs.List>
            </Tabs>
          </Specimen>

          <Specimen label="Focus">
            <Tabs defaultSelectedKey="all" className="w-auto">
              <Tabs.List type="button-brand" aria-label="Events focus">
                <Tabs.Item id="recent">Recent</Tabs.Item>
                <Tabs.Item id="all" data-force-focus="">
                  All
                </Tabs.Item>
                <Tabs.Item id="archive">Archive</Tabs.Item>
              </Tabs.List>
            </Tabs>
          </Specimen>

          <Specimen label="Disabled Archive">
            <Tabs defaultSelectedKey="recent" className="w-auto">
              <Tabs.List type="button-brand" aria-label="Events disabled">
                <Tabs.Item id="recent">Recent</Tabs.Item>
                <Tabs.Item id="all">All</Tabs.Item>
                <Tabs.Item id="archive" isDisabled>
                  Archive
                </Tabs.Item>
              </Tabs.List>
            </Tabs>
          </Specimen>
        </div>

        <div className="flex flex-wrap items-end gap-12">
          <Specimen label="Segmented (button-border, sm)">
            <Tabs defaultSelectedKey="recent" className="w-auto">
              <Tabs.List type="button-border" size="sm" aria-label="Segmented tabs sm">
                <Tabs.Item id="recent">Recent</Tabs.Item>
                <Tabs.Item id="all">All</Tabs.Item>
                <Tabs.Item id="archive">Archive</Tabs.Item>
              </Tabs.List>
            </Tabs>
          </Specimen>

          <Specimen label="Segmented (button-border, md)">
            <Tabs defaultSelectedKey="recent" className="w-auto">
              <Tabs.List type="button-border" size="md" aria-label="Segmented tabs md">
                <Tabs.Item id="recent">Recent</Tabs.Item>
                <Tabs.Item id="all">All</Tabs.Item>
                <Tabs.Item id="archive">Archive</Tabs.Item>
              </Tabs.List>
            </Tabs>
          </Specimen>

          <Specimen label="Underline">
            <div className="w-[320px]">
              <Tabs defaultSelectedKey="recent">
                <Tabs.List type="underline" aria-label="Underline tabs">
                  <Tabs.Item id="recent">Recent</Tabs.Item>
                  <Tabs.Item id="all">All</Tabs.Item>
                  <Tabs.Item id="archive">Archive</Tabs.Item>
                </Tabs.List>
              </Tabs>
            </div>
          </Specimen>

          <Specimen label="With icons and count badges">
            <div className="w-[340px]">
              <Tabs defaultSelectedKey="decks">
                <Tabs.List type="underline" aria-label="Panel tabs">
                  <Tabs.Item id="decks" icon={Stack} badge={8}>
                    Decks
                  </Tabs.Item>
                  <Tabs.Item id="notes" icon={Note}>
                    Notes
                  </Tabs.Item>
                  <Tabs.Item id="audio" icon={SpeakerHigh} badge={3}>
                    Audio
                  </Tabs.Item>
                </Tabs.List>
              </Tabs>
            </div>
          </Specimen>
        </div>
      </div>
    </SectionCard>
  )
}

export function TooltipSection(): ReactElement {
  return (
    <SectionCard
      id="tooltip"
      title="Tooltip"
      subtitle="components/ui-v2/tooltip.tsx (bg-primary-solid, arrow). Wired into icon-only Button via the tooltip prop."
    >
      <div className="flex flex-wrap items-end gap-12">
        <Specimen label="Tooltip">
          <div className="pb-2">
            <TooltipSurface title="Take to Program" arrowPlacement="top" />
          </div>
        </Specimen>

        <Specimen label="With description">
          <div className="pb-2">
            <TooltipSurface
              title="Freeze"
              description="Holds the last frame on the output until you unfreeze."
              arrowPlacement="top"
            />
          </div>
        </Specimen>

        <Specimen label="Bottom placement">
          <div className="pt-2">
            <TooltipSurface title="Open console · Enter" arrowPlacement="bottom" />
          </div>
        </Specimen>

        <Specimen label="Icon-only Button (hover/focus)">
          <Button
            size="md"
            color="secondary"
            iconLeading={Gear}
            aria-label="Settings"
            tooltip="Settings"
            tooltipDescription="Appearance, clicker and audio"
          />
        </Specimen>
      </div>
    </SectionCard>
  )
}

export function NotificationSection(): ReactElement {
  return (
    <SectionCard
      id="notification"
      title="Toast / notification"
      subtitle="components/ui-v2/notification.tsx. Composed from FeaturedIcon, card surface, link button and tertiary icon button."
    >
      <div className="flex flex-wrap items-start gap-6">
        <Specimen label="Neutral (gray)">
          <Notification
            tone="gray"
            title="Black on air"
            description="The audience sees black."
            actions={
              <Button size="sm" color="link-color">
                Undo
              </Button>
            }
            keyHint="B"
            onDismiss={() => {}}
          />
        </Specimen>

        <Specimen label="Success">
          <Notification
            tone="success"
            title="Slides imported"
            description="Sunday service has 24 slides."
            onDismiss={() => {}}
          />
        </Specimen>

        <Specimen label="Error">
          <Notification
            tone="error"
            title="Import failed"
            description="Could not open Quarterly town hall.pptx."
            actions={
              <Button size="sm" color="link-color">
                Try again
              </Button>
            }
            onDismiss={() => {}}
          />
        </Specimen>

        <Specimen label="Brand">
          <Notification
            tone="brand"
            title="Live on HDMI 1"
            description="1920×1080 output active."
            actions={
              <Button size="sm" color="link-color">
                Inspect
              </Button>
            }
            onDismiss={() => {}}
          />
        </Specimen>

        <Specimen label="Warning">
          <Notification
            tone="warning"
            title="Web page on HOLD"
            description="Last good frame is held on air."
            actions={
              <Button size="sm" color="link-color">
                Reload
              </Button>
            }
            onDismiss={() => {}}
          />
        </Specimen>
      </div>
    </SectionCard>
  )
}

export function ModalSection(): ReactElement {
  return (
    <SectionCard
      id="modal"
      title="Modal"
      subtitle="components/ui-v2/modal.tsx (overlay bg-overlay at 70%, rounded-2xl panel, shadow-xl)."
    >
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <Specimen label="Alert variant (inline static)">
          <ModalScrim className="w-full">
            <ModalPanel role="alertdialog" aria-label="Take the show off air?">
              <ModalHeader
                icon={<FeaturedIcon theme="light" color="error" size="lg" icon={Power} />}
                title="Take the show off air?"
                description="The audience will see black until you go live again. Slides stay where they are."
              />
              <ModalFooter align="stretch">
                <Button size="lg" color="secondary">
                  Cancel
                </Button>
                <Button size="lg" color="primary-destructive" keyHint="B">
                  Off air
                </Button>
              </ModalFooter>
            </ModalPanel>
          </ModalScrim>
        </Specimen>

        <div className="flex flex-col gap-5">
          <Specimen label="Standard dialog with close X (inline static)">
            <ModalScrim className="w-full">
              <ModalPanel role="dialog" aria-label="Reset layout?">
                <ModalHeader
                  icon={
                    <FeaturedIcon theme="light" color="brand" size="lg" icon={SlidersHorizontal} />
                  }
                  title="Reset layout?"
                  description="Restore the default panel arrangement for this console window."
                  onClose={() => {}}
                />
                <ModalFooter align="end">
                  <Button size="md" color="secondary">
                    Cancel
                  </Button>
                  <Button size="md" color="primary">
                    Reset
                  </Button>
                </ModalFooter>
              </ModalPanel>
            </ModalScrim>
          </Specimen>

          <Specimen label="Live portalled modal trigger">
            <DialogTrigger>
              <Button size="md" color="secondary" iconLeading={Power}>
                Open live Off air modal
              </Button>
              <ModalOverlay isDismissable>
                <Modal size="sm">
                  <Dialog role="alertdialog">
                    {({ close }) => (
                      <>
                        <ModalHeader
                          icon={<FeaturedIcon theme="light" color="error" size="lg" icon={Power} />}
                          title="Take the show off air?"
                          description="The audience will see black until you go live again. Slides stay where they are."
                          onClose={close}
                        />
                        <ModalFooter align="stretch">
                          <Button size="lg" color="secondary" onPress={close}>
                            Cancel
                          </Button>
                          <Button size="lg" color="primary-destructive" keyHint="B" onPress={close}>
                            Off air
                          </Button>
                        </ModalFooter>
                      </>
                    )}
                  </Dialog>
                </Modal>
              </ModalOverlay>
            </DialogTrigger>
          </Specimen>
        </div>
      </div>
    </SectionCard>
  )
}

export function ProgressBarSection(): ReactElement {
  return (
    <SectionCard
      id="progress-bar"
      title="Progress bar"
      subtitle="components/ui-v2/progress-bar.tsx. Label top, right and bottom with tabular-nums percentage."
    >
      <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
        <div className="flex w-[320px] max-w-full flex-col gap-4.5">
          <ProgressBar value={30} label="Importing Sunday service.pptx" labelPosition="top" />
          <ProgressBar value={72} label="Converting slides" labelPosition="top" />
          <ProgressBar value={100} label="Done" labelPosition="top" />
        </div>

        <div className="flex w-[320px] max-w-full flex-col gap-5">
          <Specimen label="Label right">
            <div className="w-[320px] max-w-full">
              <ProgressBar value={64} aria-label="Upload progress" labelPosition="right" />
            </div>
          </Specimen>

          <Specimen label="Label bottom">
            <div className="w-[320px] max-w-full">
              <ProgressBar value={45} aria-label="Export progress" labelPosition="bottom" />
            </div>
          </Specimen>
        </div>
      </div>
    </SectionCard>
  )
}

export function FeaturedIconSection(): ReactElement {
  return (
    <SectionCard
      id="featured-icon"
      title="Featured icon"
      subtitle="components/ui-v2/featured-icon.tsx: light, dark, modern, gradient and outline themes (Phosphor glyphs)."
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end gap-6">
          {FEATURED_ICON_COLORS.map(({ color, iconLight }) => (
            <Specimen key={`light-${color}`} label={color}>
              <FeaturedIcon theme="light" color={color} size="md" icon={iconLight} />
            </Specimen>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-6">
          {FEATURED_ICON_COLORS.map(({ color, iconDark }) => (
            <Specimen key={`dark-${color}`} label={`dark ${color}`}>
              <FeaturedIcon theme="dark" color={color} size="md" icon={iconDark} />
            </Specimen>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-6">
          {FEATURED_ICON_COLORS.map(({ color, iconDark }) => (
            <Specimen key={`modern-${color}`} label={`modern ${color}`}>
              <FeaturedIcon theme="modern" color={color} size="md" icon={iconDark} />
            </Specimen>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-6">
          {FEATURED_ICON_COLORS.map(({ color, iconLight }) => (
            <Specimen key={`gradient-${color}`} label={`gradient ${color}`}>
              <FeaturedIcon theme="gradient" color={color} size="md" icon={iconLight} />
            </Specimen>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-6">
          {FEATURED_ICON_COLORS.map(({ color, iconLight }) => (
            <Specimen key={`outline-${color}`} label={`outline ${color}`}>
              <FeaturedIcon theme="outline" color={color} size="md" icon={iconLight} />
            </Specimen>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-6">
          {FEATURED_ICON_SIZES.map((sz) => (
            <Specimen key={sz} label={sz}>
              <FeaturedIcon theme="light" color="brand" size={sz} icon={Broadcast} />
            </Specimen>
          ))}
        </div>
      </div>
    </SectionCard>
  )
}

export function EmptyStateSection(): ReactElement {
  return (
    <SectionCard
      id="empty-state"
      title="Empty state"
      subtitle="components/ui-v2/empty-state.tsx (sm and md sizes, composed without PRO avatar rings)."
    >
      <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2">
        <div className="rounded-[12px] bg-secondary_alt ring-1 ring-secondary ring-inset">
          <EmptyState
            size="md"
            icon={Stack}
            title="No decks yet"
            description="Import slides, a PDF or a web page. Everything you add shows up here."
            actions={
              <>
                <Button size="md" color="secondary" iconLeading={UploadSimple}>
                  Import files
                </Button>
                <Button size="md" color="primary" iconLeading={Plus}>
                  Add web page
                </Button>
              </>
            }
          />
        </div>

        <div className="rounded-[12px] bg-secondary_alt ring-1 ring-secondary ring-inset">
          <EmptyState
            size="sm"
            icon={Note}
            title="No notes for this slide"
            description="Speaker notes from the deck show here."
            actions={
              <Button size="sm" color="secondary" iconLeading={Plus}>
                Open deck
              </Button>
            }
          />
        </div>
      </div>
    </SectionCard>
  )
}
