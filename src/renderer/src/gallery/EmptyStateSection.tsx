import type { ReactElement } from 'react'
import { File06, LayersThree01, Plus, Upload01 } from '../components/icons'
import { EmptyState } from '../components/ui-v2/application/empty-state/empty-state'
import { Button } from '../components/ui-v2/base/buttons/button'
import { GallerySectionCard } from './section-frame'

export function EmptyStateSection(): ReactElement {
  return (
    <GallerySectionCard
      id="empty-state"
      title="Empty state"
      subtitle="components/ui-v2/application/empty-state/empty-state.tsx (Untitled CLI). Sizes sm and md."
    >
      <div className="grid grid-cols-1 items-start gap-6 md:grid-cols-2">
        <div className="overflow-hidden rounded-xl bg-secondary_alt p-8 ring-1 ring-secondary ring-inset">
          <EmptyState size="md">
            <EmptyState.Header pattern="circle" patternSize="sm">
              <EmptyState.FeaturedIcon color="gray" theme="modern" icon={LayersThree01} />
            </EmptyState.Header>
            <EmptyState.Content>
              <EmptyState.Title>No decks yet</EmptyState.Title>
              <EmptyState.Description>
                Import slides, a PDF or a web page. Everything you add shows up here.
              </EmptyState.Description>
            </EmptyState.Content>
            <EmptyState.Footer>
              <Button size="md" color="secondary" iconLeading={Upload01}>
                Import files
              </Button>
              <Button size="md" color="primary" iconLeading={Plus}>
                Add web page
              </Button>
            </EmptyState.Footer>
          </EmptyState>
        </div>

        <div className="overflow-hidden rounded-xl bg-secondary_alt p-8 ring-1 ring-secondary ring-inset">
          <EmptyState size="sm">
            <EmptyState.Header pattern="none">
              <EmptyState.FeaturedIcon color="gray" theme="modern" icon={File06} />
            </EmptyState.Header>
            <EmptyState.Content>
              <EmptyState.Title>No notes for this slide</EmptyState.Title>
              <EmptyState.Description>
                Speaker notes from the deck show here.
              </EmptyState.Description>
            </EmptyState.Content>
            <EmptyState.Footer>
              <Button size="sm" color="secondary" iconLeading={Plus}>
                Open deck
              </Button>
            </EmptyState.Footer>
          </EmptyState>
        </div>
      </div>
    </GallerySectionCard>
  )
}
