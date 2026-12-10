import type { ReactElement } from 'react'
import { Button } from '../components/ui-v2/base/buttons/button'
import { Kbd } from '../components/ui/kbd'
import { StatusBadge } from '../components/ui-v2/status-badge'
import { UpNextCard } from '../components/ui-v2/bridgecast'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

function DeckNavigation(): ReactElement {
  return (
    <div className="grid grid-cols-2 gap-2">
      <Button size="xs" color="secondary" className="up-next-deck-button">
        Prev deck <Kbd>Shift+D</Kbd>
      </Button>
      <Button size="xs" color="secondary" className="up-next-deck-button">
        Next deck <Kbd>D</Kbd>
      </Button>
    </div>
  )
}

function Preview({ title }: { title: string }): ReactElement {
  return (
    <div className="relative aspect-video w-full overflow-hidden rounded-lg bg-primary-solid">
      <div className="flex size-full flex-col justify-end p-4 text-white">
        <span className="text-lg font-semibold">{title}</span>
        <span className="text-xs text-white/70">Opening keynote</span>
      </div>
    </div>
  )
}

export function UpNextSection(): ReactElement {
  return (
    <GallerySectionCard
      id="up-next"
      title="Up next"
      subtitle="components/ui-v2/bridgecast/up-next-card.tsx — slide-led card, frozen Preview, and compact-height behavior."
    >
      <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
        <GallerySpecimen label="Next slide">
          <div className="w-full max-w-sm rounded-xl bg-primary_alt p-4 ring-1 ring-secondary_alt ring-inset">
            <UpNextCard
              preview={<Preview title="Three priorities" />}
              badge={<StatusBadge status="next" size="sm" />}
              deckName="Opening keynote"
              position="3 / 24"
              caption={
                <>
                  {' '}
                  <Kbd>Space</Kbd> or <kbd>→</kbd> takes slide 3 to air.
                </>
              }
              navigation={<DeckNavigation />}
            />
          </div>
        </GallerySpecimen>
        <GallerySpecimen label="Frozen Preview">
          <div className="w-full max-w-sm rounded-xl bg-primary_alt p-4 ring-1 ring-secondary_alt ring-inset">
            <UpNextCard
              preview={<Preview title="The year ahead" />}
              deckName="Opening keynote"
              position="2 / 24"
              caption={<>Frozen: the audience still sees slide 2. This is slide 2.</>}
              navigation={<DeckNavigation />}
            />
          </div>
        </GallerySpecimen>
      </div>
    </GallerySectionCard>
  )
}
