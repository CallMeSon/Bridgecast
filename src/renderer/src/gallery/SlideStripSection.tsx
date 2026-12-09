import type { ReactElement } from 'react'
import { SlideStripThumbnail } from '../components/ui-v2/bridgecast/slide-strip-thumbnail'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

function Sample({ role, number }: { role: 'live' | 'next'; number: number }): ReactElement {
  return (
    <div className="th w-40" data-role={role}>
      <SlideStripThumbnail number={number} role={role}>
        <div className="slide flex h-full items-end bg-secondary_alt p-3 text-sm font-semibold text-primary">
          {role === 'live' ? 'Welcome' : 'Today’s agenda'}
        </div>
      </SlideStripThumbnail>
    </div>
  )
}

export function SlideStripSection(): ReactElement {
  return (
    <GallerySectionCard
      id="slide-strip"
      title="Slide strip"
      subtitle="Live and next markers stay visible on the slide number chip in either orientation."
    >
      <div className="flex flex-wrap gap-4">
        <GallerySpecimen label="Live on Program">
          <Sample role="live" number={2} />
        </GallerySpecimen>
        <GallerySpecimen label="Next">
          <Sample role="next" number={3} />
        </GallerySpecimen>
      </div>
    </GallerySectionCard>
  )
}
