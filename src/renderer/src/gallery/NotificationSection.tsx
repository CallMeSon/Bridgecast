import type { ReactElement } from 'react'
import { Button } from '../components/ui-v2/base/buttons/button'
import { Notification } from '../components/ui-v2/notification'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

export function NotificationSection(): ReactElement {
  return (
    <GallerySectionCard
      id="notification"
      title="Toast / notification"
      subtitle="components/ui-v2/notification.tsx (composed from free FeaturedIcon + Button + Untitled icons; PRO toast not copied)."
    >
      <div className="flex flex-wrap items-start gap-6">
        <GallerySpecimen label="Neutral (gray)">
          <Notification
            tone="gray"
            title="Black on air"
            description="The audience sees black."
            actions={
              <Button size="sm" color="link-color">
                Undo
              </Button>
            }
            onDismiss={() => {}}
          />
        </GallerySpecimen>

        <GallerySpecimen label="Success">
          <Notification
            tone="success"
            title="Slides imported"
            description="Sunday service has 24 slides."
            onDismiss={() => {}}
          />
        </GallerySpecimen>

        <GallerySpecimen label="Error">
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
        </GallerySpecimen>

        <GallerySpecimen label="Brand">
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
        </GallerySpecimen>

        <GallerySpecimen label="Warning">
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
        </GallerySpecimen>
      </div>
    </GallerySectionCard>
  )
}
