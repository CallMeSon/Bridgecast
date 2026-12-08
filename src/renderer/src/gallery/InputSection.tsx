import { type ReactElement, type ReactNode } from 'react'
import { Globe01, SearchMd } from '../components/icons'
import { Input } from '../components/ui-v2/base/input/input'
import { InputNumber } from '../components/ui-v2/base/input/input-number'
import { SearchInput } from '../components/ui-v2/search-input'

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

export function InputSection(): ReactElement {
  return (
    <SectionCard
      id="input"
      title="Input"
      subtitle="components/ui-v2/base/input. Text field with label, hint, error, leading icon and shortcut chip; number field with stepper."
    >
      <div className="grid grid-cols-3 items-start gap-6">
        <Input
          label="Event name"
          defaultValue="Annual Leadership Summit 2026"
          hint="Shown on Home and in the window title."
        />
        <Input label="Placeholder" placeholder="Name this event" />
        <Input label="Disabled" defaultValue="Sunday service" isDisabled />

        <Input
          label="Page address"
          defaultValue="https://"
          isInvalid
          hint="Enter a full web address, starting with https://."
        />
        <Input label="Leading icon" icon={Globe01} defaultValue="omt://bridgecast-main" />
        <Input label="Shortcut" placeholder="Search events" shortcut="⌘/" />
      </div>

      <hr className="h-px w-full border-0 bg-border-secondary" />

      <div className="flex flex-wrap items-start gap-6">
        {(['sm', 'md', 'lg'] as const).map((size) => (
          <Specimen key={size} label={`Size ${size}`}>
            <Input
              size={size}
              aria-label={`Input ${size}`}
              placeholder={`Size ${size}`}
              defaultValue="1920 x 1080"
            />
          </Specimen>
        ))}
      </div>

      <hr className="h-px w-full border-0 bg-border-secondary" />

      <div className="grid grid-cols-3 items-start gap-6">
        <InputNumber
          label="Slide delay"
          defaultValue={5}
          minValue={0}
          maxValue={60}
          className="tabular-nums"
        />
        <InputNumber
          label="Volume boost (horizontal)"
          defaultValue={100}
          minValue={0}
          maxValue={200}
          step={5}
          orientation="horizontal"
          className="tabular-nums"
        />
        <InputNumber
          label="Frame rate (disabled)"
          defaultValue={60}
          isDisabled
          className="tabular-nums"
        />
      </div>

      <hr className="h-px w-full border-0 bg-border-secondary" />

      <div className="grid grid-cols-3 items-start gap-6">
        <SearchInput label="Search events" placeholder="Search events" shortcut="⌘/" />
        <SearchInput label="Search" defaultValue="leadership" shortcut="⌘/" />
        <SearchInput label="Search (small)" size="sm" placeholder="Search decks" />
      </div>

      <div className="flex flex-wrap items-center gap-6">
        <Specimen label="Search icon in a plain input">
          <Input aria-label="Search decks" icon={SearchMd} placeholder="Search decks" />
        </Specimen>
      </div>
    </SectionCard>
  )
}
