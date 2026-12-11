import { type ReactElement, type ReactNode } from 'react'
import { Monitor01, Tv01 } from '../components/icons'
import { Select, type SelectItemType } from '../components/ui-v2/base/select/select'
import { SelectItem } from '../components/ui-v2/base/select/select-item'
import { SelectList } from '../components/ui-v2/select-list'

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

const DISPLAY_ITEMS: SelectItemType[] = [
  { id: 'hdmi-1', label: 'HDMI display 1', supportingText: '1920×1080', icon: Monitor01 },
  { id: 'hdmi-2', label: 'HDMI display 2', supportingText: '2560×1440', icon: Monitor01 },
  { id: 'builtin', label: 'Built-in display', supportingText: '1920×1200', icon: Monitor01 },
  {
    id: 'remote',
    label: 'Remote display',
    supportingText: 'Not connected',
    icon: Tv01,
    isDisabled: true
  }
]

export function SelectSection(): ReactElement {
  return (
    <SectionCard
      id="select"
      title="Select"
      subtitle="components/ui-v2/base/select. Trigger with label, hint, placeholder, icon and supporting text; list item states shown on the static list surface."
    >
      <div className="grid grid-cols-3 items-start gap-6">
        <Select label="Output display" items={DISPLAY_ITEMS} defaultValue="hdmi-1">
          {(item) => <SelectItem {...item} />}
        </Select>

        <Select
          label="Output display (placeholder)"
          items={DISPLAY_ITEMS}
          placeholder="Pick a display"
        >
          {(item) => <SelectItem {...item} />}
        </Select>

        <Select
          label="Output display (disabled)"
          items={DISPLAY_ITEMS}
          defaultValue="hdmi-1"
          isDisabled
        >
          {(item) => <SelectItem {...item} />}
        </Select>

        <Select
          label="Output display (invalid)"
          items={DISPLAY_ITEMS}
          defaultValue="hdmi-1"
          isInvalid
          hint="This display is not connected."
        >
          {(item) => <SelectItem {...item} />}
        </Select>

        <Select
          label="With hint"
          items={DISPLAY_ITEMS}
          defaultValue="builtin"
          hint="Used for the operator window."
        >
          {(item) => <SelectItem {...item} />}
        </Select>

        <Select
          label="Leading icon fallback"
          icon={Tv01}
          items={DISPLAY_ITEMS}
          defaultValue="builtin"
        >
          {(item) => <SelectItem {...item} />}
        </Select>
      </div>

      <div className="flex flex-wrap items-start gap-12">
        {(['sm', 'md', 'lg'] as const).map((size) => (
          <Specimen key={size} label={`Size ${size}`}>
            <Select
              size={size}
              aria-label={`Select ${size}`}
              items={DISPLAY_ITEMS}
              defaultValue="hdmi-1"
            >
              {(item) => <SelectItem {...item} />}
            </Select>
          </Specimen>
        ))}
      </div>

      <hr className="h-px w-full border-0 bg-border-secondary" />

      <div className="flex flex-wrap items-start gap-10">
        <Specimen label="List items (selected, disabled)">
          <SelectList
            aria-label="Output display options"
            selectionMode="single"
            defaultSelectedKeys={['hdmi-1']}
          >
            <SelectItem
              id="hdmi-1"
              label="HDMI display 1"
              supportingText="1920×1080"
              icon={Monitor01}
            />
            <SelectItem
              id="hdmi-2"
              label="HDMI display 2"
              supportingText="2560×1440"
              icon={Monitor01}
            />
            <SelectItem
              id="builtin"
              label="Built-in display"
              supportingText="1920×1200"
              icon={Monitor01}
            />
            <SelectItem
              id="remote"
              label="Remote display"
              supportingText="Not connected"
              icon={Tv01}
              isDisabled
            />
          </SelectList>
        </Specimen>

        <Specimen label="Checkbox indicator">
          <SelectList
            aria-label="Output display options with checkbox indicator"
            selectionMode="multiple"
            defaultSelectedKeys={['hdmi-1', 'builtin']}
          >
            <SelectItem
              id="hdmi-1"
              label="HDMI display 1"
              supportingText="1920×1080"
              icon={Monitor01}
              selectionIndicator="checkbox"
            />
            <SelectItem
              id="hdmi-2"
              label="HDMI display 2"
              supportingText="2560×1440"
              icon={Monitor01}
              selectionIndicator="checkbox"
            />
            <SelectItem
              id="builtin"
              label="Built-in display"
              supportingText="1920×1200"
              icon={Monitor01}
              selectionIndicator="checkbox"
            />
          </SelectList>
        </Specimen>
      </div>
    </SectionCard>
  )
}
