import type { ReactElement } from 'react'
import { LayersThree01, LayoutGrid01, List } from '../components/icons'
import { ButtonGroup, ButtonGroupItem } from '../components/ui-v2/base/button-group/button-group'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

const GROUP_SIZES = ['sm', 'md', 'lg'] as const

export function ButtonGroupSection(): ReactElement {
  return (
    <GallerySectionCard
      id="button-group"
      title="Button group"
      subtitle="components/ui-v2/base/button-group/button-group.tsx (Untitled CLI). Single selection, text and icon items."
    >
      <div className="flex flex-wrap items-end gap-8">
        <GallerySpecimen label="Default (Fit selected)">
          <ButtonGroup defaultSelectedKeys={['fit']} disallowEmptySelection>
            <ButtonGroupItem id="fit">Fit</ButtonGroupItem>
            <ButtonGroupItem id="fill">Fill</ButtonGroupItem>
            <ButtonGroupItem id="stretch">Stretch</ButtonGroupItem>
          </ButtonGroup>
        </GallerySpecimen>

        <GallerySpecimen label="Selected Stretch">
          <ButtonGroup defaultSelectedKeys={['stretch']} disallowEmptySelection>
            <ButtonGroupItem id="fit">Fit</ButtonGroupItem>
            <ButtonGroupItem id="fill">Fill</ButtonGroupItem>
            <ButtonGroupItem id="stretch">Stretch</ButtonGroupItem>
          </ButtonGroup>
        </GallerySpecimen>

        <GallerySpecimen label="Disabled">
          <ButtonGroup defaultSelectedKeys={['fit']} isDisabled>
            <ButtonGroupItem id="fit">Fit</ButtonGroupItem>
            <ButtonGroupItem id="fill">Fill</ButtonGroupItem>
            <ButtonGroupItem id="stretch">Stretch</ButtonGroupItem>
          </ButtonGroup>
        </GallerySpecimen>

        <GallerySpecimen label="Icon group">
          <ButtonGroup size="md" defaultSelectedKeys={['grid']} disallowEmptySelection>
            <ButtonGroupItem id="grid" iconLeading={LayoutGrid01} aria-label="Grid" />
            <ButtonGroupItem id="list" iconLeading={List} aria-label="List" />
            <ButtonGroupItem id="strip" iconLeading={LayersThree01} aria-label="Strip" />
          </ButtonGroup>
        </GallerySpecimen>
      </div>

      <div className="flex flex-wrap items-end gap-8">
        {GROUP_SIZES.map((sz) => (
          <GallerySpecimen key={sz} label={`Size ${sz}`}>
            <ButtonGroup size={sz} defaultSelectedKeys={['fit']} disallowEmptySelection>
              <ButtonGroupItem id="fit">Fit</ButtonGroupItem>
              <ButtonGroupItem id="fill">Fill</ButtonGroupItem>
              <ButtonGroupItem id="stretch">Stretch</ButtonGroupItem>
            </ButtonGroup>
          </GallerySpecimen>
        ))}
      </div>
    </GallerySectionCard>
  )
}
