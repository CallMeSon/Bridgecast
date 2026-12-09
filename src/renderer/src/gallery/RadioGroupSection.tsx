import { type ReactElement, type ReactNode } from 'react'
import { RadioButton, RadioGroup } from '../components/ui-v2/base/radio-buttons/radio-buttons'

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

function GroupLabel({ children }: { children: ReactNode }): ReactElement {
  return <span className="text-sm font-medium text-secondary">{children}</span>
}

export function RadioGroupSection(): ReactElement {
  return (
    <SectionCard
      id="radio-group"
      title="Radio group"
      subtitle="components/ui-v2/base/radio-buttons. Group and radio with label and description, sizes sm and md. Radio cards are not in the free set."
    >
      <div className="flex flex-wrap items-start gap-12">
        <div className="flex flex-col gap-2">
          <GroupLabel>Canvas</GroupLabel>
          <RadioGroup aria-label="Canvas" defaultValue="1080p">
            <RadioButton value="1080p" label="Full HD" hint="1920×1080, the default for HDMI." />
            <RadioButton value="4k" label="4K UHD" hint="3840×2160" />
            <RadioButton value="720p" label="HD" hint="1280×720" />
            <RadioButton
              value="match"
              label="Match HDMI display"
              hint="Connect the HDMI display first."
              isDisabled
            />
            <RadioButton
              value="custom"
              label="Custom size"
              hint="Pick your own width and height."
            />
          </RadioGroup>
        </div>

        <div className="flex flex-col gap-2">
          <GroupLabel>Canvas (md)</GroupLabel>
          <RadioGroup aria-label="Canvas md" size="md" defaultValue="1080p">
            <RadioButton value="1080p" label="Full HD" hint="1920×1080" />
            <RadioButton value="4k" label="4K UHD" hint="3840×2160" />
            <RadioButton value="match" label="Match HDMI display" isDisabled />
          </RadioGroup>
        </div>

        <div className="flex flex-col gap-2">
          <GroupLabel>States</GroupLabel>
          <RadioGroup aria-label="States" defaultValue="selected">
            <RadioButton value="unselected" label="Unselected" />
            <RadioButton value="selected" label="Selected" />
            <RadioButton value="disabled" label="Disabled" isDisabled />
            <RadioButton value="disabled-selected" label="Disabled selected" isDisabled />
          </RadioGroup>
        </div>

        <div className="flex flex-col gap-2">
          <GroupLabel>Horizontal</GroupLabel>
          <RadioGroup
            aria-label="Horizontal"
            orientation="horizontal"
            defaultValue="a"
            className="flex-row flex-wrap"
          >
            <RadioButton value="a" label="A" />
            <RadioButton value="b" label="B" />
            <RadioButton value="c" label="C" />
          </RadioGroup>
        </div>
      </div>
    </SectionCard>
  )
}
