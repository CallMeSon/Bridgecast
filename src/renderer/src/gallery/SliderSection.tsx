import { type ReactElement, type ReactNode } from 'react'
import { Slider } from '../components/ui-v2/base/slider/slider'
import { Fader } from '../components/ui-v2/fader'

function SectionCard({
  id,
  title,
  subtitle,
  children
}: {
  id: string
  title: string
  subtitle: string
  children: ReactNode
}): ReactElement {
  return (
    <section
      data-gallery-section={id}
      className="flex flex-col gap-5 rounded-xl bg-primary_alt p-6 shadow-xs ring-1 ring-secondary_alt ring-inset"
    >
      <div className="flex flex-col gap-0.5">
        <h2 className="m-0 text-lg font-semibold text-primary">{title}</h2>
        <p className="m-0 text-sm text-tertiary">{subtitle}</p>
      </div>
      {children}
    </section>
  )
}

function Specimen({ label, children }: { label: string; children: ReactNode }): ReactElement {
  return (
    <div className="flex flex-col items-start gap-2">
      {children}
      <span className="text-xs font-medium text-tertiary">{label}</span>
    </div>
  )
}

export function SliderSection(): ReactElement {
  return (
    <SectionCard
      id="slider"
      title="Slider"
      subtitle="components/ui-v2/base/slider. Horizontal slider with hidden, bottom or floating value label; vertical audio fader wrapper with tabular numbers."
    >
      <div className="flex flex-wrap items-start gap-12">
        <Specimen label="Default">
          <div className="w-60">
            <Slider aria-label="Default volume" defaultValue={70} />
          </div>
        </Specimen>
        <Specimen label="Value below">
          <div className="w-60">
            <Slider aria-label="Volume with value below" defaultValue={45} labelPosition="bottom" />
          </div>
        </Specimen>
        <Specimen label="Floating value tip">
          <div className="w-60 pt-9">
            <Slider
              aria-label="Volume with tip"
              defaultValue={45}
              labelPosition="top-floating"
              labelFormatter={(value) => `${Math.round(value)}%`}
            />
          </div>
        </Specimen>
        <Specimen label="Disabled">
          <div className="w-60">
            <Slider aria-label="Disabled slider" defaultValue={30} isDisabled />
          </div>
        </Specimen>
        <Specimen label="Range, two thumbs">
          <div className="w-60">
            <Slider aria-label="Range" defaultValue={[25, 75]} />
          </div>
        </Specimen>
      </div>

      <hr className="h-px w-full border-0 bg-border-secondary" />

      <div className="flex flex-wrap items-end gap-10">
        <Specimen label="Master fader">
          <Fader label="Master" defaultValue={80} />
        </Specimen>
        <Specimen label="Deck 1">
          <Fader label="Deck 1" defaultValue={65} />
        </Specimen>
        <Specimen label="Deck 2">
          <Fader label="Deck 2" defaultValue={40} />
        </Specimen>
        <Specimen label="BGM">
          <Fader label="BGM" defaultValue={55} />
        </Specimen>
        <Specimen label="Muted (disabled)">
          <Fader label="Muted" defaultValue={0} isDisabled />
        </Specimen>
      </div>
    </SectionCard>
  )
}
