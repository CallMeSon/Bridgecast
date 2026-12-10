import type { ReactElement } from 'react'
import {
  ArrowRight,
  DotsHorizontal,
  Folder,
  Play,
  Plus,
  Power01,
  Settings01,
  Trash01,
  type IconComponent
} from '../components/icons'
import { Button, type ButtonProps } from '../components/ui-v2/base/buttons/button'
import { ButtonWithTooltip } from '../components/ui-v2/button-with-tooltip'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

type ButtonColor = NonNullable<ButtonProps['color']>
type ButtonSize = NonNullable<ButtonProps['size']>

const BUTTON_SIZES: readonly ButtonSize[] = ['xs', 'sm', 'md', 'lg', 'xl']

interface ButtonRow {
  label: string
  color: ButtonColor
  text: string
  iconLeading?: IconComponent
  iconTrailing?: IconComponent
}

const BUTTON_ROWS: readonly ButtonRow[] = [
  { label: 'Primary', color: 'primary', text: 'Open console' },
  { label: 'Secondary', color: 'secondary', text: 'Open another', iconLeading: Folder },
  { label: 'Tertiary', color: 'tertiary', text: 'Cancel' },
  { label: 'Destructive', color: 'primary-destructive', text: 'Off air', iconLeading: Power01 },
  {
    label: 'Destructive secondary',
    color: 'secondary-destructive',
    text: 'Remove deck',
    iconLeading: Trash01
  },
  { label: 'Destructive tertiary', color: 'tertiary-destructive', text: 'Clear slides' },
  { label: 'Link color', color: 'link-color', text: 'Learn more', iconTrailing: ArrowRight },
  { label: 'Link gray', color: 'link-gray', text: 'Skip' },
  { label: 'Link destructive', color: 'link-destructive', text: 'Delete event' }
]

export function ButtonSection(): ReactElement {
  return (
    <GallerySectionCard
      id="button"
      title="Buttons"
      subtitle="components/ui-v2/base/buttons/button.tsx (Untitled CLI) + button-with-tooltip.tsx wrapper."
    >
      <div className="grid grid-cols-5 items-center gap-x-4 gap-y-3.5">
        <span className="text-xs font-medium text-tertiary">Variant</span>
        <span className="text-xs font-medium text-tertiary">Default</span>
        <span className="text-xs font-medium text-tertiary">Disabled</span>
        <span className="text-xs font-medium text-tertiary">Loading</span>
        <span className="text-xs font-medium text-tertiary">Loading + text</span>

        {BUTTON_ROWS.map((row) => (
          <div key={row.color} className="contents">
            <span className="text-sm font-medium text-secondary">{row.label}</span>
            <div>
              <Button
                size="md"
                color={row.color}
                iconLeading={row.iconLeading}
                iconTrailing={row.iconTrailing}
              >
                {row.text}
              </Button>
            </div>
            <div>
              <Button
                size="md"
                color={row.color}
                iconLeading={row.iconLeading}
                iconTrailing={row.iconTrailing}
                isDisabled
              >
                {row.text}
              </Button>
            </div>
            <div>
              <Button
                size="md"
                color={row.color}
                iconLeading={row.iconLeading}
                iconTrailing={row.iconTrailing}
                isLoading
              >
                {row.text}
              </Button>
            </div>
            <div>
              <Button
                size="md"
                color={row.color}
                iconLeading={row.iconLeading}
                iconTrailing={row.iconTrailing}
                isLoading
                showTextWhileLoading
              >
                {row.text}
              </Button>
            </div>
          </div>
        ))}
      </div>

      <hr className="h-px w-full border-0 bg-border-secondary" />

      <div className="flex flex-wrap items-end gap-6">
        {BUTTON_SIZES.map((sz) => (
          <GallerySpecimen key={sz} label={`Size ${sz}`}>
            <Button size={sz} color="primary" iconLeading={Play}>
              Take
            </Button>
          </GallerySpecimen>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-6">
        <GallerySpecimen label="Icon-only + tooltip (secondary)">
          <ButtonWithTooltip
            size="md"
            color="secondary"
            iconLeading={Settings01}
            aria-label="Settings"
            tooltip="Settings"
            tooltipDescription="Appearance, clicker and audio"
          />
        </GallerySpecimen>
        <GallerySpecimen label="Icon-only + tooltip (primary)">
          <ButtonWithTooltip
            size="md"
            color="primary"
            iconLeading={ArrowRight}
            aria-label="Next slide"
            tooltip="Next slide"
          />
        </GallerySpecimen>
        <GallerySpecimen label="Icon-only + tooltip (tertiary)">
          <ButtonWithTooltip
            size="md"
            color="tertiary"
            iconLeading={DotsHorizontal}
            aria-label="More options"
            tooltip="More options"
          />
        </GallerySpecimen>
        <GallerySpecimen label="Icon-only xs">
          <ButtonWithTooltip
            size="xs"
            color="secondary"
            iconLeading={Plus}
            aria-label="Add panel"
            tooltip="Add panel"
          />
        </GallerySpecimen>
        <GallerySpecimen label="Icon-only disabled">
          <ButtonWithTooltip
            size="md"
            color="secondary"
            iconLeading={Settings01}
            aria-label="Settings"
            tooltip="Settings"
            isDisabled
          />
        </GallerySpecimen>
      </div>
    </GallerySectionCard>
  )
}
