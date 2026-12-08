import { type ReactElement, type ReactNode } from 'react'
import { Toggle } from '../components/ui-v2/base/toggle/toggle'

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

export function ToggleSection(): ReactElement {
  return (
    <SectionCard
      id="toggle"
      title="Toggle (switch)"
      subtitle="components/ui-v2/base/toggle. Sizes sm and md, slim variant, label and description, disabled states."
    >
      <div className="flex flex-wrap items-start gap-7">
        <Specimen label="Off">
          <Toggle label="Show slide numbers" />
        </Specimen>
        <Specimen label="On">
          <Toggle label="Show slide numbers" defaultSelected />
        </Specimen>
        <Specimen label="Disabled off">
          <Toggle label="Show slide numbers" isDisabled />
        </Specimen>
        <Specimen label="Disabled on">
          <Toggle label="Show slide numbers" defaultSelected isDisabled />
        </Specimen>
        <Specimen label="md with hint">
          <Toggle
            size="md"
            defaultSelected
            label="Play sound on this PC"
            hint="Deck volume x master volume."
          />
        </Specimen>
        <Specimen label="md off">
          <Toggle size="md" label="Send over OMT" hint="Anyone on the LAN can pick it up." />
        </Specimen>
        <Specimen label="Slim off">
          <Toggle slim label="Slim" />
        </Specimen>
        <Specimen label="Slim on">
          <Toggle slim defaultSelected label="Slim" />
        </Specimen>
        <Specimen label="Bare">
          <Toggle aria-label="Switch without label" />
        </Specimen>
      </div>
    </SectionCard>
  )
}
