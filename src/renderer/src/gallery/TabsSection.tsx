import type { ReactElement } from 'react'
import { File06, LayersThree01, VolumeMax } from '../components/icons'
import { Tabs } from '../components/ui-v2/application/tabs/tabs'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

export function TabsSection(): ReactElement {
  return (
    <GallerySectionCard
      id="tabs"
      title="Tabs"
      subtitle="components/ui-v2/application/tabs/tabs.tsx (Untitled CLI). button-brand, button-gray, button-border (segmented), button-minimal, underline, and vertical line."
    >
      <div className="flex flex-col gap-6">
        <div className="flex flex-wrap items-end gap-9">
          <GallerySpecimen label="button-brand (with count badges & disabled)">
            <Tabs defaultSelectedKey="recent" className="w-auto">
              <Tabs.List type="button-brand" aria-label="Events filter">
                <Tabs.Item id="recent" badge={6}>
                  Recent
                </Tabs.Item>
                <Tabs.Item id="all" badge={24}>
                  All
                </Tabs.Item>
                <Tabs.Item id="archive" isDisabled>
                  Archive
                </Tabs.Item>
              </Tabs.List>
            </Tabs>
          </GallerySpecimen>

          <GallerySpecimen label="button-gray">
            <Tabs defaultSelectedKey="recent" className="w-auto">
              <Tabs.List type="button-gray" aria-label="Gray tabs">
                <Tabs.Item id="recent">Recent</Tabs.Item>
                <Tabs.Item id="all">All</Tabs.Item>
                <Tabs.Item id="archive">Archive</Tabs.Item>
              </Tabs.List>
            </Tabs>
          </GallerySpecimen>

          <GallerySpecimen label="button-minimal">
            <Tabs defaultSelectedKey="recent" className="w-auto">
              <Tabs.List type="button-minimal" aria-label="Minimal tabs">
                <Tabs.Item id="recent">Recent</Tabs.Item>
                <Tabs.Item id="all">All</Tabs.Item>
                <Tabs.Item id="archive">Archive</Tabs.Item>
              </Tabs.List>
            </Tabs>
          </GallerySpecimen>
        </div>

        <div className="flex flex-wrap items-end gap-10">
          <GallerySpecimen label="Segmented (button-border, sm)">
            <Tabs defaultSelectedKey="recent" className="w-auto">
              <Tabs.List type="button-border" size="sm" aria-label="Segmented tabs sm">
                <Tabs.Item id="recent">Recent</Tabs.Item>
                <Tabs.Item id="all">All</Tabs.Item>
                <Tabs.Item id="archive">Archive</Tabs.Item>
              </Tabs.List>
            </Tabs>
          </GallerySpecimen>

          <GallerySpecimen label="Segmented (button-border, md)">
            <Tabs defaultSelectedKey="recent" className="w-auto">
              <Tabs.List type="button-border" size="md" aria-label="Segmented tabs md">
                <Tabs.Item id="recent">Recent</Tabs.Item>
                <Tabs.Item id="all">All</Tabs.Item>
                <Tabs.Item id="archive">Archive</Tabs.Item>
              </Tabs.List>
            </Tabs>
          </GallerySpecimen>

          <GallerySpecimen label="Underline (sm)">
            <div className="w-80">
              <Tabs defaultSelectedKey="recent">
                <Tabs.List type="underline" aria-label="Underline tabs">
                  <Tabs.Item id="recent">Recent</Tabs.Item>
                  <Tabs.Item id="all">All</Tabs.Item>
                  <Tabs.Item id="archive">Archive</Tabs.Item>
                </Tabs.List>
              </Tabs>
            </div>
          </GallerySpecimen>

          <GallerySpecimen label="Underline with icons and badges">
            <div className="w-80">
              <Tabs defaultSelectedKey="decks">
                <Tabs.List type="underline" aria-label="Panel tabs">
                  <Tabs.Item id="decks" icon={LayersThree01} badge={8}>
                    Decks
                  </Tabs.Item>
                  <Tabs.Item id="notes" icon={File06}>
                    Notes
                  </Tabs.Item>
                  <Tabs.Item id="audio" icon={VolumeMax} badge={3}>
                    Audio
                  </Tabs.Item>
                </Tabs.List>
              </Tabs>
            </div>
          </GallerySpecimen>

          <GallerySpecimen label="Vertical line">
            <Tabs orientation="vertical" defaultSelectedKey="appearance" className="w-auto">
              <Tabs.List orientation="vertical" type="line" aria-label="Settings sections">
                <Tabs.Item id="appearance">Appearance</Tabs.Item>
                <Tabs.Item id="clicker">Clicker</Tabs.Item>
                <Tabs.Item id="sound">Sound</Tabs.Item>
              </Tabs.List>
            </Tabs>
          </GallerySpecimen>
        </div>
      </div>
    </GallerySectionCard>
  )
}
