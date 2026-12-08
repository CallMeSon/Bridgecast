import { type ReactElement, useState } from 'react'
import {
  ProgramZoomToolbar,
  clampZoomLevel,
  viewportRectFromZoom,
  type PanDirection
} from '../components/ui-v2/bridgecast'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

export function ZoomToolbarSection(): ReactElement {
  const [level, setLevel] = useState(2)
  const [center, setCenter] = useState({ x: 0.65, y: 0.55 })

  const handlePan = (dir: PanDirection): void => {
    const step = 0.1
    setCenter((prev) => ({
      x: dir === 'left' ? prev.x - step : dir === 'right' ? prev.x + step : prev.x,
      y: dir === 'up' ? prev.y - step : dir === 'down' ? prev.y + step : prev.y
    }))
  }

  return (
    <GallerySectionCard
      id="zoom-toolbar"
      title="Program zoom toolbar"
      subtitle="components/ui-v2/bridgecast/program-zoom-toolbar.tsx — overlay bottom-right on the Program monitor, pan + mini-map when zoomed."
    >
      <div className="flex flex-col gap-6">
        <div className="grid grid-cols-1 gap-6 md:grid-cols-2">
          <GallerySpecimen label="At rest (1×, 65% opacity)">
            <div className="relative aspect-video w-full overflow-hidden rounded-lg border-2 border-brand bg-black">
              <div className="flex size-full flex-col justify-end bg-primary-solid p-5">
                <span className="text-lg font-bold text-white">The year ahead</span>
                <span className="text-xs text-white/70">Opening keynote · 1920×1080</span>
              </div>
              <ProgramZoomToolbar level={1} zoomed={false} showMinimap />
            </div>
          </GallerySpecimen>

          <GallerySpecimen label="Zoomed (2× interactive, pan + mini-map)">
            <div className="relative aspect-video w-full overflow-hidden rounded-lg border-2 border-brand bg-black">
              <div className="flex size-full flex-col justify-end bg-primary-solid p-5">
                <span className="text-display-xs font-bold text-white">The year ahead</span>
                <span className="text-sm text-white/70">Zoom preview only</span>
              </div>
              <ProgramZoomToolbar
                level={level}
                zoomed={level > 1}
                viewportRect={viewportRectFromZoom(level, center.x, center.y)}
                isEmphasized
                showMinimap
                onZoomOut={() => setLevel((z) => clampZoomLevel(z - 0.5))}
                onZoomIn={() => setLevel((z) => clampZoomLevel(z + 0.5))}
                onFit={() => {
                  setLevel(1)
                  setCenter({ x: 0.5, y: 0.5 })
                }}
                onPan={handlePan}
              />
            </div>
          </GallerySpecimen>
        </div>

        <div className="flex flex-wrap items-center gap-6">
          <GallerySpecimen label="Multiplier format (1×)">
            <ProgramZoomToolbar level={1} zoomed={false} isEmphasized />
          </GallerySpecimen>
          <GallerySpecimen label="Percent format (200% zoomed)">
            <ProgramZoomToolbar level={2} zoomed labelFormat="percent" isEmphasized />
          </GallerySpecimen>
        </div>
      </div>
    </GallerySectionCard>
  )
}
