import { type ReactElement, useState } from 'react'
import { Edit02, Play, Trash01, VolumeMax } from '../components/icons'
import { DeckCard, DeckRow, type DeckMenuItem } from '../components/ui-v2/bridgecast'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

const SAMPLE_MENU: readonly DeckMenuItem[] = [
  { id: 'take', label: 'Take to air', icon: Play, addon: 'Enter' },
  { id: 'rename', label: 'Rename', icon: Edit02, addon: 'F2' },
  { id: 'sound', label: 'Sound…', icon: VolumeMax },
  {
    id: 'remove',
    label: 'Remove deck…',
    icon: Trash01,
    isDestructive: true,
    separatorBefore: true
  }
]

export function DecksSection(): ReactElement {
  const [selectedId, setSelectedId] = useState('panel-qa')

  return (
    <GallerySectionCard
      id="decks"
      title="Decks row (list A) & deck card (grid C)"
      subtitle="components/ui-v2/bridgecast/deck-row.tsx & deck-card.tsx — 64×36 list rows, 16:9 grid cards, status badges, and 200 px overflow check."
    >
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-start gap-6">
          <GallerySpecimen label="List view A (288 px default, all states)">
            <div
              role="listbox"
              aria-label="Decks list"
              className="flex w-72 flex-col overflow-hidden rounded-xl bg-primary_alt py-1 ring-1 ring-secondary_alt ring-inset"
            >
              <DeckRow
                name="Opening keynote"
                meta="24 slides · Native"
                kind="ppt"
                isLive
                statuses={[{ status: 'live' }]}
                menuItems={SAMPLE_MENU}
                onSelect={() => setSelectedId('opening')}
              />
              <DeckRow
                name="Sponsor loop"
                meta="12 slides · Video"
                kind="video"
                isSelected={selectedId === 'sponsor'}
                statuses={[{ status: 'next' }]}
                menuItems={SAMPLE_MENU}
                onSelect={() => setSelectedId('sponsor')}
              />
              <DeckRow
                name="Live poll"
                meta="Web page"
                kind="web"
                isSelected={selectedId === 'poll'}
                statuses={[{ status: 'ready' }]}
                menuItems={SAMPLE_MENU}
                alwaysShowMenu
                onSelect={() => setSelectedId('poll')}
              />
              <DeckRow
                name="Panel Q&A"
                meta="6 pages · PDF"
                kind="pdf"
                isSelected={selectedId === 'panel-qa'}
                statuses={[{ status: 'hold' }]}
                menuItems={SAMPLE_MENU}
                onSelect={() => setSelectedId('panel-qa')}
              />
              <DeckRow
                name="Broken stream"
                meta="Web page"
                kind="web"
                statuses={[{ status: 'error' }]}
                menuItems={SAMPLE_MENU}
              />
              <DeckRow
                name="Closing remarks"
                meta="9 slides"
                kind="importing"
                importProgress={40}
                statuses={[{ status: 'loading', label: 'Importing 40%' }]}
                menuItems={SAMPLE_MENU}
              />
            </div>
          </GallerySpecimen>

          <GallerySpecimen label="Grid view C (200 px single column — long name + LIVE no overlap)">
            <div
              role="listbox"
              aria-label="Decks grid narrow"
              className="flex w-50 flex-col gap-2 overflow-hidden rounded-xl bg-primary_alt p-3 ring-1 ring-secondary_alt ring-inset"
            >
              <DeckCard
                name="Annual Leadership Summit Opening Keynote Deck 2026"
                meta="24 slides · PPT"
                kind="ppt"
                isLive
                status={{ status: 'live' }}
                menuItems={SAMPLE_MENU}
              />
              <DeckCard
                name="Sponsor loop"
                meta="12 slides · Video"
                kind="video"
                isNext
                status={{ status: 'next' }}
                menuItems={SAMPLE_MENU}
              />
            </div>
          </GallerySpecimen>

          <GallerySpecimen label="Grid view C (2 columns — live, next, hover/menu, selected)">
            <div
              role="listbox"
              aria-label="Decks grid 2-column"
              className="grid w-80 grid-cols-2 gap-2 overflow-hidden rounded-xl bg-primary_alt p-3 ring-1 ring-secondary_alt ring-inset"
            >
              <DeckCard
                name="Opening keynote"
                meta="24 slides · PPT"
                kind="ppt"
                isLive
                status={{ status: 'live' }}
                menuItems={SAMPLE_MENU}
              />
              <DeckCard
                name="Sponsor loop"
                meta="12 slides · Video"
                kind="video"
                isNext
                menuItems={SAMPLE_MENU}
              />
              <DeckCard
                name="Live poll"
                meta="Web page"
                kind="web"
                status={{ status: 'ready' }}
                menuItems={SAMPLE_MENU}
                alwaysShowMenu
              />
              <DeckCard
                name="Panel Q&A"
                meta="6 pages · PDF"
                kind="pdf"
                isSelected
                menuItems={SAMPLE_MENU}
              />
            </div>
          </GallerySpecimen>
        </div>
      </div>
    </GallerySectionCard>
  )
}
