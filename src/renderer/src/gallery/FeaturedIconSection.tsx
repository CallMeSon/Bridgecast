import type { ReactElement } from 'react'
import {
  AlertCircle,
  CheckCircle,
  LayersThree01,
  PauseCircle,
  Power01,
  Signal02,
  type IconComponent
} from '../components/icons'
import { FeaturedIcon } from '../components/ui-v2/foundations/featured-icon/featured-icon'
import { GallerySectionCard, GallerySpecimen } from './section-frame'

type FeaturedColor = 'brand' | 'gray' | 'error' | 'warning' | 'success'
type FeaturedSize = 'sm' | 'md' | 'lg' | 'xl'

const COLORS: readonly {
  color: FeaturedColor
  iconLight: IconComponent
  iconDark: IconComponent
}[] = [
  { color: 'brand', iconLight: Signal02, iconDark: Signal02 },
  { color: 'gray', iconLight: LayersThree01, iconDark: LayersThree01 },
  { color: 'error', iconLight: AlertCircle, iconDark: Power01 },
  { color: 'warning', iconLight: PauseCircle, iconDark: PauseCircle },
  { color: 'success', iconLight: CheckCircle, iconDark: CheckCircle }
]

const SIZES: readonly FeaturedSize[] = ['sm', 'md', 'lg', 'xl']

export function FeaturedIconSection(): ReactElement {
  return (
    <GallerySectionCard
      id="featured-icon"
      title="Featured icon"
      subtitle="components/ui-v2/foundations/featured-icon/featured-icon.tsx (Untitled CLI). Themes: light, dark, modern, modern-neue, gradient, outline."
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end gap-6">
          {COLORS.map(({ color, iconLight }) => (
            <GallerySpecimen key={`light-${color}`} label={`light ${color}`}>
              <FeaturedIcon theme="light" color={color} size="md" icon={iconLight} />
            </GallerySpecimen>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-6">
          {COLORS.map(({ color, iconDark }) => (
            <GallerySpecimen key={`dark-${color}`} label={`dark ${color}`}>
              <FeaturedIcon theme="dark" color={color} size="md" icon={iconDark} />
            </GallerySpecimen>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-6">
          {COLORS.map(({ color, iconDark }) => (
            <GallerySpecimen key={`modern-${color}`} label={`modern ${color}`}>
              <FeaturedIcon theme="modern" color={color} size="md" icon={iconDark} />
            </GallerySpecimen>
          ))}
          <GallerySpecimen label="modern-neue gray">
            <FeaturedIcon theme="modern-neue" color="gray" size="md" icon={LayersThree01} />
          </GallerySpecimen>
        </div>

        <div className="flex flex-wrap items-end gap-6">
          {COLORS.map(({ color, iconLight }) => (
            <GallerySpecimen key={`gradient-${color}`} label={`gradient ${color}`}>
              <FeaturedIcon theme="gradient" color={color} size="md" icon={iconLight} />
            </GallerySpecimen>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-6">
          {COLORS.map(({ color, iconLight }) => (
            <GallerySpecimen key={`outline-${color}`} label={`outline ${color}`}>
              <div className="p-3">
                <FeaturedIcon theme="outline" color={color} size="md" icon={iconLight} />
              </div>
            </GallerySpecimen>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-6">
          {SIZES.map((sz) => (
            <GallerySpecimen key={sz} label={`Size ${sz}`}>
              <FeaturedIcon theme="light" color="brand" size={sz} icon={Signal02} />
            </GallerySpecimen>
          ))}
        </div>
      </div>
    </GallerySectionCard>
  )
}
