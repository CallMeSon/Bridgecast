import { type ReactElement, useState } from 'react'
import type { Density, PanelStyle } from '../appearance'
import { DockTabBar, type DockAddPanelItem, type DockTabItem } from '../components/ui-v2/bridgecast'
import { cx } from '../components/ui-v2/cx'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

const SAMPLE_ADD_PANELS: readonly DockAddPanelItem[] = [
  { id: 'decks', label: 'Decks', isOpen: true },
  { id: 'slide-strip', label: 'Slide strip', isOpen: true },
  { id: 'up-next', label: 'Up next', isOpen: true },
  { id: 'deck-settings', label: 'Deck settings', isOpen: true },
  { id: 'notes', label: 'Notes', isOpen: false },
  { id: 'audio', label: 'Audio', isOpen: true }
]

const THREE_TABS: readonly DockTabItem[] = [
  { id: 'deck-settings', label: 'Deck settings' },
  { id: 'notes', label: 'Notes' },
  { id: 'audio', label: 'Audio' }
]

const HOVER_TABS: readonly DockTabItem[] = [
  { id: 'deck-settings', label: 'Deck settings' },
  { id: 'notes', label: 'Notes', isHovered: true },
  { id: 'audio', label: 'Audio' }
]

function DockFrame({
  panelStyle,
  density,
  children
}: {
  panelStyle: PanelStyle
  density: Density
  children: ReactElement
}): ReactElement {
  return (
    <div
      className={cx(
        'w-80 overflow-hidden bg-primary_alt',
        panelStyle === 'square'
          ? 'rounded-none border-r border-b border-secondary'
          : 'rounded-xl ring-1 ring-secondary_alt ring-inset'
      )}
    >
      {children}
      <div
        className={cx(
          'flex h-7 items-center text-xs text-tertiary',
          density === 'compact' ? 'px-3' : 'px-4'
        )}
      >
        Panel content
      </div>
    </div>
  )
}

export function DockTabBarSection({
  density = 'standard',
  panelStyle = 'rounded'
}: {
  density?: Density
  panelStyle?: PanelStyle
}): ReactElement {
  const [activeId, setActiveId] = useState('deck-settings')

  return (
    <GallerySectionCard
      id="dock-tab-bar"
      title="Dock tab bar"
      subtitle="components/ui-v2/bridgecast/dock-tab-bar.tsx — standard (36 px) and compact (32 px), active outline + brand underline, close X, + menu, … options, drag-over."
    >
      <div className="flex flex-wrap items-start gap-6">
        <GallerySpecimen
          label={`Single tab (${density}, ${density === 'compact' ? '32' : '36'} px)`}
        >
          <DockFrame panelStyle={panelStyle} density={density}>
            <DockTabBar
              tabs={[{ id: 'decks', label: 'Decks' }]}
              activeTabId="decks"
              density={density}
              addPanelItems={SAMPLE_ADD_PANELS}
            />
          </DockFrame>
        </GallerySpecimen>

        <GallerySpecimen
          label={`Three tabs, interactive (${density}, ${density === 'compact' ? '32' : '36'} px)`}
        >
          <DockFrame panelStyle={panelStyle} density={density}>
            <DockTabBar
              tabs={THREE_TABS}
              activeTabId={activeId}
              density={density}
              addPanelItems={SAMPLE_ADD_PANELS}
              onSelectTab={setActiveId}
            />
          </DockFrame>
        </GallerySpecimen>

        <GallerySpecimen label="Hover on inactive tab (close appears)">
          <DockFrame panelStyle={panelStyle} density={density}>
            <DockTabBar
              tabs={HOVER_TABS}
              activeTabId="deck-settings"
              density={density}
              addPanelItems={SAMPLE_ADD_PANELS}
            />
          </DockFrame>
        </GallerySpecimen>

        <GallerySpecimen label="Drag over (drop marker + brand bar)">
          <DockFrame panelStyle={panelStyle} density={density}>
            <DockTabBar
              tabs={[
                { id: 'deck-settings', label: 'Deck settings' },
                { id: 'audio', label: 'Audio' }
              ]}
              activeTabId="deck-settings"
              density={density}
              addPanelItems={SAMPLE_ADD_PANELS}
              dragOverIndex={1}
            />
          </DockFrame>
        </GallerySpecimen>

        <GallerySpecimen label="Compact density (32 px, narrow without …)">
          <DockFrame panelStyle={panelStyle} density="compact">
            <DockTabBar
              tabs={THREE_TABS}
              activeTabId="deck-settings"
              density="compact"
              showGroupMenu={false}
              addPanelItems={SAMPLE_ADD_PANELS}
            />
          </DockFrame>
        </GallerySpecimen>
      </div>
    </GallerySectionCard>
  )
}
