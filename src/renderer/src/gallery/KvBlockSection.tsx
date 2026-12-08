import { type ReactElement, useState } from 'react'
import { KvUploadBlock } from '../components/ui-v2/bridgecast'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

export function KvBlockSection(): ReactElement {
  const [onAir, setOnAir] = useState(true)

  return (
    <GallerySectionCard
      id="kv-block"
      title="KV upload block"
      subtitle="components/ui-v2/bridgecast/kv-upload-block.tsx — empty upload prompt, drag-over, filled thumbnail + filename + … menu, and on-air KV state."
    >
      <div className="flex flex-wrap items-start gap-6">
        <GallerySpecimen label="Empty (upload prompt)">
          <div className="w-72 overflow-hidden rounded-xl bg-primary_alt ring-1 ring-secondary_alt ring-inset">
            <KvUploadBlock />
          </div>
        </GallerySpecimen>

        <GallerySpecimen label="Empty (drag over)">
          <div className="w-72 overflow-hidden rounded-xl bg-primary_alt ring-1 ring-secondary_alt ring-inset">
            <KvUploadBlock isDragOver />
          </div>
        </GallerySpecimen>

        <GallerySpecimen label="Filled (standby, … menu Replace / Remove)">
          <div className="w-72 overflow-hidden rounded-xl bg-primary_alt ring-1 ring-secondary_alt ring-inset">
            <KvUploadBlock fileName="welcome-screen.png" />
          </div>
        </GallerySpecimen>

        <GallerySpecimen label="On air (KV badge, interactive toggle)">
          <div className="w-72 overflow-hidden rounded-xl bg-primary_alt ring-1 ring-secondary_alt ring-inset">
            <KvUploadBlock
              fileName="welcome-screen.png"
              isOnAir={onAir}
              onToggleOnAir={() => setOnAir((v) => !v)}
            />
          </div>
        </GallerySpecimen>
      </div>
    </GallerySectionCard>
  )
}
