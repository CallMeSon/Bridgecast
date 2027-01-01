import { type ReactElement, useState } from 'react'
import { DeckViewSwitch, type DeckView } from '../components/ui-v2/bridgecast'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

export function DecksSection(): ReactElement {
  const [view, setView] = useState<DeckView>('list')

  return (
    <GallerySectionCard
      id="decks"
      title="Decks view switch"
      subtitle="components/ui-v2/bridgecast/deck-view-switch.tsx - list or grid."
    >
      <div className="flex flex-wrap items-center gap-4">
        <GallerySpecimen label="View switch (list A / grid C)">
          <DeckViewSwitch value={view} onChange={setView} />
        </GallerySpecimen>
        <span className="text-sm text-secondary">Selected: {view}</span>
      </div>
    </GallerySectionCard>
  )
}
