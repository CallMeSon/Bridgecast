import { type ReactElement, type ReactNode } from 'react'
import {
  ArrowDown,
  ArrowUp,
  Edit02,
  Expand06,
  Headphones01,
  Minimize01,
  Trash01
} from '../components/icons'
import { Dropdown } from '../components/ui-v2/base/dropdown/dropdown'
import { DropdownDestructiveItem } from '../components/ui-v2/dropdown-destructive-item'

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

function Surface({ children }: { children: ReactNode }): ReactElement {
  return (
    <div className="w-62 rounded-lg bg-bg-primary py-1 shadow-lg ring-1 ring-secondary_alt">
      {children}
    </div>
  )
}

export function DropdownSection(): ReactElement {
  return (
    <SectionCard
      id="dropdown"
      title="Dropdown menu"
      subtitle="components/ui-v2/base/dropdown. Items with icon and shortcut, sections, separator, selection indicators and a destructive item."
    >
      <div className="flex flex-wrap items-start gap-10">
        <Specimen label="Deck menu">
          <Surface>
            <Dropdown.Menu
              aria-label="Deck actions"
              selectionMode="single"
              defaultSelectedKeys={['fit']}
            >
              <Dropdown.Item id="rename" label="Rename" icon={Edit02} addon="F2" />
              <Dropdown.Item id="up" label="Move up" icon={ArrowUp} addon="Alt+↑" />
              <Dropdown.Item id="down" label="Move down" icon={ArrowDown} addon="Alt+↓" />
              <Dropdown.Separator />
              <Dropdown.Item id="sound" label="Sound..." icon={Headphones01} />
              <Dropdown.Separator />
              <Dropdown.Section aria-label="Display mode">
                <Dropdown.SectionHeader>Display mode</Dropdown.SectionHeader>
                <Dropdown.Item
                  id="fit"
                  label="Fit"
                  icon={Expand06}
                  selectionIndicator="checkmark"
                />
                <Dropdown.Item id="fill" label="Fill" icon={Minimize01} />
              </Dropdown.Section>
              <Dropdown.Separator />
              <DropdownDestructiveItem id="remove" label="Remove deck..." icon={Trash01} />
            </Dropdown.Menu>
          </Surface>
        </Specimen>

        <Specimen label="Disabled items">
          <Surface>
            <Dropdown.Menu aria-label="Deck actions disabled preview">
              <Dropdown.Item id="rename" label="Rename" icon={Edit02} addon="F2" />
              <Dropdown.Item id="up" label="Move up" icon={ArrowUp} addon="Alt+↑" isDisabled />
              <Dropdown.Item id="down" label="Move down" icon={ArrowDown} addon="Alt+↓" />
              <Dropdown.Separator />
              <Dropdown.Item id="sound" label="Sound..." icon={Headphones01} isDisabled />
            </Dropdown.Menu>
          </Surface>
        </Specimen>

        <Specimen label="Selection indicators">
          <Surface>
            <Dropdown.Menu
              aria-label="Selection indicators"
              selectionMode="multiple"
              defaultSelectedKeys={['check', 'checkbox', 'radio', 'toggle']}
            >
              <Dropdown.Item id="check" label="Checkmark" selectionIndicator="checkmark" />
              <Dropdown.Item id="checkbox" label="Checkbox" selectionIndicator="checkbox" />
              <Dropdown.Item id="radio" label="Radio" selectionIndicator="radio" />
              <Dropdown.Item id="toggle" label="Toggle" selectionIndicator="toggle" />
            </Dropdown.Menu>
          </Surface>
        </Specimen>

        <Specimen label="Trigger (dots button)">
          <Dropdown.Root>
            <Dropdown.DotsButton />
            <Dropdown.Popover>
              <Dropdown.Menu aria-label="More options menu">
                <Dropdown.Item id="rename" label="Rename" icon={Edit02} />
                <Dropdown.Separator />
                <DropdownDestructiveItem id="remove" label="Remove" icon={Trash01} />
              </Dropdown.Menu>
            </Dropdown.Popover>
          </Dropdown.Root>
        </Specimen>
      </div>
    </SectionCard>
  )
}
