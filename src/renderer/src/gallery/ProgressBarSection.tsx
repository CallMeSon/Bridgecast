import type { ReactElement } from 'react'
import {
  ProgressBarCircle,
  ProgressBarHalfCircle
} from '../components/ui-v2/base/progress-indicators/progress-circles'
import { ProgressBar } from '../components/ui-v2/base/progress-indicators/progress-indicators'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

export function ProgressBarSection(): ReactElement {
  return (
    <GallerySectionCard
      id="progress-bar"
      title="Progress bar"
      subtitle="components/ui-v2/base/progress-indicators/progress-indicators.tsx and progress-circles.tsx (Untitled CLI)."
    >
      <div className="grid grid-cols-1 gap-8 md:grid-cols-2">
        <div className="flex w-80 max-w-full flex-col gap-5">
          <GallerySpecimen label="Bar only (30%, 72%, 100%)">
            <div className="flex w-80 max-w-full flex-col gap-3">
              <ProgressBar value={30} />
              <ProgressBar value={72} />
              <ProgressBar value={100} />
            </div>
          </GallerySpecimen>

          <GallerySpecimen label="Label right">
            <div className="w-80 max-w-full">
              <ProgressBar value={64} labelPosition="right" />
            </div>
          </GallerySpecimen>

          <GallerySpecimen label="Label bottom">
            <div className="w-80 max-w-full">
              <ProgressBar value={45} labelPosition="bottom" />
            </div>
          </GallerySpecimen>
        </div>

        <div className="flex w-80 max-w-full flex-col gap-10 pt-8">
          <GallerySpecimen label="Top floating">
            <div className="w-80 max-w-full pt-4">
              <ProgressBar value={56} labelPosition="top-floating" />
            </div>
          </GallerySpecimen>

          <GallerySpecimen label="Bottom floating">
            <div className="w-80 max-w-full pb-8">
              <ProgressBar value={78} labelPosition="bottom-floating" />
            </div>
          </GallerySpecimen>
        </div>
      </div>

      <hr className="h-px w-full border-0 bg-border-secondary" />

      <div className="flex flex-wrap items-end gap-8">
        <GallerySpecimen label="Circle xxs">
          <ProgressBarCircle value={40} size="xxs" label="Import" />
        </GallerySpecimen>
        <GallerySpecimen label="Circle xs">
          <ProgressBarCircle value={72} size="xs" label="Slides" />
        </GallerySpecimen>
        <GallerySpecimen label="Half circle xxs">
          <ProgressBarHalfCircle value={60} size="xxs" label="Sync" />
        </GallerySpecimen>
        <GallerySpecimen label="Half circle xs">
          <ProgressBarHalfCircle value={85} size="xs" label="Ready" />
        </GallerySpecimen>
      </div>
    </GallerySectionCard>
  )
}
