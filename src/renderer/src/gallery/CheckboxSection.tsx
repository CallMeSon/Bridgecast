import { type ReactElement, type ReactNode } from 'react'
import { Checkbox } from '../components/ui-v2/base/checkbox/checkbox'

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

export function CheckboxSection(): ReactElement {
  return (
    <SectionCard
      id="checkbox"
      title="Checkbox"
      subtitle="components/ui-v2/base/checkbox. Sizes sm and md; label, description, indeterminate and disabled states."
    >
      <div className="flex flex-wrap items-start gap-7">
        <Specimen label="Unchecked">
          <Checkbox label="Hide cursor" />
        </Specimen>
        <Specimen label="Checked">
          <Checkbox label="Hide cursor" defaultSelected />
        </Specimen>
        <Specimen label="Indeterminate">
          <Checkbox label="Some decks" isIndeterminate />
        </Specimen>
        <Specimen label="Disabled">
          <Checkbox label="Hide cursor" isDisabled />
        </Specimen>
        <Specimen label="Disabled checked">
          <Checkbox label="Hide cursor" defaultSelected isDisabled />
        </Specimen>
        <Specimen label="With description">
          <Checkbox label="Loop video" hint="Restarts when it ends." defaultSelected />
        </Specimen>
        <Specimen label="md, with description">
          <Checkbox size="md" label="Loop video" hint="Restarts when it ends." />
        </Specimen>
        <Specimen label="md, checked">
          <Checkbox size="md" label="Loop video" defaultSelected />
        </Specimen>
        <Specimen label="Bare">
          <Checkbox aria-label="Select deck" />
        </Specimen>
      </div>
    </SectionCard>
  )
}
