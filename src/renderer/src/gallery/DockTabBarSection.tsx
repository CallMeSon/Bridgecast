import { type ReactElement, useState } from 'react'
import { DockTabBar, type DockAddPanelItem, type DockTabItem } from '../components/ui-v2/bridgecast'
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

function DockFrame({ children }: { children: ReactElement }): ReactElement {
  return (
    <div className="w-80 overflow-hidden rounded-xl bg-primary_alt ring-1 ring-secondary_alt ring-inset">
      {children}
      <div className="flex h-7 items-center px-3 text-xs text-tertiary">Panel content</div>
    </div>
  )
}

export function DockTabBarSection(): ReactElement {
  const [activeId, setActiveId] = useState('deck-settings')

  return (
    <GallerySectionCard
      id="dock-tab-bar"
      title="Dock tab bar"
      subtitle="components/ui-v2/bridgecast/dock-tab-bar.tsx — standard (36 px) and compact (32 px), active outline + brand underline, close X, + menu, … options, drag-over."
    >
      <div className="flex flex-wrap items-start gap-6">
        <GallerySpecimen label="Single tab (standard, 36 px)">
          <DockFrame>
            <DockTabBar
              tabs={[{ id: 'decks', label: 'Decks' }]}
              activeTabId="decks"
              addPanelItems={SAMPLE_ADD_PANELS}
            />
          </DockFrame>
        </GallerySpecimen>

        <GallerySpecimen label="Three tabs, interactive (standard, 36 px)">
          <DockFrame>
            <DockTabBar
              tabs={THREE_TABS}
              activeTabId={activeId}
              addPanelItems={SAMPLE_ADD_PANELS}
              onSelectTab={setActiveId}
            />
          </DockFrame>
        </GallerySpecimen>

        <GallerySpecimen label="Hover on inactive tab (close appears)">
          <DockFrame>
            <DockTabBar
              tabs={HOVER_TABS}
              activeTabId="deck-settings"
              addPanelItems={SAMPLE_ADD_PANELS}
            />
          </DockFrame>
        </GallerySpecimen>

        <GallerySpecimen label="Drag over (drop marker + brand bar)">
          <DockFrame>
            <DockTabBar
              tabs={[
                { id: 'deck-settings', label: 'Deck settings' },
                { id: 'audio', label: 'Audio' }
              ]}
              activeTabId="deck-settings"
              addPanelItems={SAMPLE_ADD_PANELS}
              dragOverIndex={1}
            />
          </DockFrame>
        </GallerySpecimen>

        <GallerySpecimen label="Compact density (32 px, narrow without …)">
          <DockFrame>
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
