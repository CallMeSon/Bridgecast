import type { ReactElement } from 'react'
import { InfoCircle, Settings01, Snowflake01 } from '../components/icons'
import { Button } from '../components/ui-v2/base/buttons/button'
import { Tooltip, TooltipTrigger } from '../components/ui-v2/base/tooltip/tooltip'
import { ButtonWithTooltip } from '../components/ui-v2/button-with-tooltip'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

export function TooltipSection(): ReactElement {
  return (
    <GallerySectionCard
      id="tooltip"
      title="Tooltip"
      subtitle="components/ui-v2/base/tooltip/tooltip.tsx (Untitled CLI). Hover or focus any trigger below; wired into icon-only controls via ButtonWithTooltip."
    >
      <div className="flex flex-wrap items-end gap-10">
        <GallerySpecimen label="Top with arrow (hover/focus)">
          <Tooltip title="Take to Program" arrow placement="top">
            <Button size="md" color="secondary">
              Hover for tooltip
            </Button>
          </Tooltip>
        </GallerySpecimen>

        <GallerySpecimen label="With description">
          <Tooltip
            title="Freeze"
            description="Holds the last frame on the output until you unfreeze."
            arrow
            placement="top"
          >
            <Button size="md" color="secondary" iconLeading={Snowflake01}>
              Freeze
            </Button>
          </Tooltip>
        </GallerySpecimen>

        <GallerySpecimen label="Bottom placement">
          <Tooltip title="Open console · Enter" arrow placement="bottom">
            <TooltipTrigger className="inline-flex items-center gap-1.5 text-sm font-medium text-secondary">
              <InfoCircle size={16} aria-hidden="true" />
              <span>Shortcut info</span>
            </TooltipTrigger>
          </Tooltip>
        </GallerySpecimen>

        <GallerySpecimen label="Icon-only ButtonWithTooltip">
          <ButtonWithTooltip
            size="md"
            color="secondary"
            iconLeading={Settings01}
            aria-label="Settings"
            tooltip="Settings"
            tooltipDescription="Appearance, clicker and audio"
          />
        </GallerySpecimen>
      </div>
    </GallerySectionCard>
  )
}
