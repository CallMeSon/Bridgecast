import type { ReactElement } from 'react'
import type { Density } from '../appearance'
import {
  CanvasStatusChip,
  ClickerStatusChip,
  OffAirButton,
  OutputStatusChip,
  SoundStatusChip
} from '../components/ui-v2/bridgecast'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

export function HeaderChipsSection({
  density = 'standard'
}: {
  density?: Density
}): ReactElement {
  return (
    <GallerySectionCard
      id="header-chips"
      title="Header status chips"
      subtitle="components/ui-v2/bridgecast/header-status-chips.tsx — HDMI / OMT / NDI (On, Off, Error), Sound, Canvas, Clicker, Off air destructive button, and compact icon-only density."
    >
      <div className="flex flex-col gap-6">
        <GallerySpecimen
          label={
            density === 'compact'
              ? 'Active density (compact < 1280 px): icon-only with tooltips, Off air on air'
              : 'Standard density (>= 1280 px): icon + label + state word (on: dot only), Canvas, Clicker, Off air'
          }
        >
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-bg-primary px-3 py-2 ring-1 ring-secondary ring-inset">
            <ClickerStatusChip />
            <OutputStatusChip kind="hdmi" status="on" density={density} isPressed />
            <OutputStatusChip kind="omt" status="off" density={density} />
            <OutputStatusChip kind="ndi" status="error" density={density} />
            <SoundStatusChip isOn statusWord="On" density={density} />
            <CanvasStatusChip resolution="1920×1080" density={density} />
            <span aria-hidden="true" className="mx-1 h-5 w-px bg-border-secondary" />
            <OffAirButton isOnAir />
          </div>
        </GallerySpecimen>

        <GallerySpecimen label="Compact density (< 1280 px): icon-only with tooltips, Off air disabled when standby">
          <div className="flex flex-wrap items-center gap-1 rounded-xl bg-bg-primary px-3 py-2 ring-1 ring-secondary ring-inset">
            <ClickerStatusChip status="on" />
            <OutputStatusChip kind="hdmi" status="on" density="compact" />
            <OutputStatusChip kind="omt" status="off" density="compact" />
            <OutputStatusChip kind="ndi" status="error" density="compact" />
            <SoundStatusChip isOn={false} statusWord="Off" density="compact" />
            <CanvasStatusChip resolution="1920×1080" density="compact" />
            <span aria-hidden="true" className="mx-1 h-5 w-px bg-border-secondary" />
            <OffAirButton isOnAir={false} />
          </div>
        </GallerySpecimen>
      </div>
    </GallerySectionCard>
  )
}
