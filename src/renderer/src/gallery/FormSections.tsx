import {
  ArrowDown,
  ArrowUp,
  ArrowsHorizontal,
  ArrowsIn,
  ArrowsOut,
  Copy,
  Desktop,
  DotsThree,
  Globe,
  Monitor,
  PencilSimple,
  SpeakerHigh,
  Television,
  Trash
} from '@phosphor-icons/react'
import { type ReactElement, type ReactNode } from 'react'
import { ListBox as AriaListBox } from 'react-aria-components'
import { Button } from '../components/ui-v2/base/buttons/button'
import { Checkbox } from '../components/ui-v2/checkbox'
import { Dropdown } from '../components/ui-v2/dropdown'
import { Input } from '../components/ui-v2/input'
import { NumberInput } from '../components/ui-v2/number-input'
import { RadioButton, RadioCard, RadioGroup } from '../components/ui-v2/radio-group'
import { SearchInput } from '../components/ui-v2/search-input'
import {
  Select,
  SelectItem,
  SelectListSurface,
  type SelectItemType
} from '../components/ui-v2/select'
import { Fader, Slider } from '../components/ui-v2/slider'
import { Toggle } from '../components/ui-v2/toggle'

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
      className="flex flex-col gap-5 rounded-[12px] bg-primary_alt p-6 shadow-xs ring-1 ring-secondary_alt ring-inset"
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
  { id: 'hdmi-1', label: 'HDMI display 1', supportingText: '1920×1080', icon: Monitor },
  { id: 'hdmi-2', label: 'HDMI display 2', supportingText: '2560×1440', icon: Monitor },
  { id: 'builtin', label: 'Built-in display', supportingText: '1920×1200', icon: Monitor },
  { id: 'window', label: 'Window on this screen', icon: Desktop },
  {
    id: 'remote',
    label: 'Remote display',
    supportingText: 'Not connected',
    icon: Television,
    isDisabled: true
  }
]

export function ToggleSection(): ReactElement {
  return (
    <SectionCard
      id="toggle"
      title="Toggle (switch)"
      subtitle="components/ui-v2/toggle.tsx. Sizes sm and md."
    >
      <div className="flex flex-wrap items-start gap-7">
        <Specimen label="Off">
          <Toggle label="Show slide numbers" />
        </Specimen>
        <Specimen label="Off, hover">
          <Toggle label="Show slide numbers" data-force-hover="" />
        </Specimen>
        <Specimen label="On">
          <Toggle label="Show slide numbers" defaultSelected />
        </Specimen>
        <Specimen label="On, hover">
          <Toggle label="Show slide numbers" defaultSelected data-force-hover="" />
        </Specimen>
        <Specimen label="Focus">
          <Toggle label="Show slide numbers" defaultSelected data-force-focus="" />
        </Specimen>
        <Specimen label="Disabled off">
          <Toggle label="Show slide numbers" isDisabled />
        </Specimen>
        <Specimen label="Disabled on">
          <Toggle label="Show slide numbers" defaultSelected isDisabled />
        </Specimen>
      </div>

      <div className="flex flex-wrap items-center gap-12">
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
      </div>
    </SectionCard>
  )
}

export function CheckboxSection(): ReactElement {
  return (
    <SectionCard id="checkbox" title="Checkbox" subtitle="components/ui-v2/checkbox.tsx.">
      <div className="flex flex-wrap items-center gap-7">
        <Specimen label="Unchecked">
          <Checkbox label="Hide cursor" />
        </Specimen>
        <Specimen label="Hover">
          <Checkbox label="Hide cursor" data-force-hover="" />
        </Specimen>
        <Specimen label="Checked">
          <Checkbox label="Hide cursor" defaultSelected />
        </Specimen>
        <Specimen label="Indeterminate">
          <Checkbox label="Some decks" isIndeterminate />
        </Specimen>
        <Specimen label="Focus">
          <Checkbox label="Hide cursor" defaultSelected data-force-focus="" />
        </Specimen>
        <Specimen label="Disabled">
          <Checkbox label="Hide cursor" isDisabled />
        </Specimen>
        <Specimen label="Disabled checked">
          <Checkbox label="Hide cursor" defaultSelected isDisabled />
        </Specimen>
        <Specimen label="With hint">
          <Checkbox label="Loop video" hint="Restarts when it ends." defaultSelected />
        </Specimen>
      </div>
    </SectionCard>
  )
}

export function RadioGroupSection(): ReactElement {
  return (
    <SectionCard
      id="radio-group"
      title="Radio group"
      subtitle="components/ui-v2/radio-group.tsx (sm). Card style is composed from the radio plus the Card surface."
    >
      <div className="grid grid-cols-[1.2fr_1fr_1fr] items-start gap-6">
        <RadioGroup label="Canvas" defaultValue="1080p">
          <RadioButton value="1080p" label="Full HD" hint="1920×1080, the default for HDMI." />
          <RadioButton value="4k" label="4K UHD" hint="3840×2160" />
          <RadioButton value="720p" label="HD" hint="1280×720" />
          <RadioButton
            value="match"
            label="Match HDMI display"
            hint="Connect the HDMI display first."
            isDisabled
          />
          <RadioButton value="custom" label="Custom size" hint="Pick your own width and height." />
        </RadioGroup>

        <RadioGroup label="Canvas (card style)" defaultValue="1080p" className="gap-2.5">
          <RadioCard value="1080p" label="Full HD" hint="1920×1080" />
          <RadioCard value="4k" label="4K UHD" hint="3840×2160" />
          <RadioCard
            value="match"
            label="Match HDMI display"
            hint="Connect the HDMI display first."
            isDisabled
          />
        </RadioGroup>

        <div className="flex flex-col gap-3.5">
          <RadioGroup label="States" defaultValue="selected">
            <RadioButton value="unselected" label="Unselected" />
            <RadioButton value="hover" label="Hover" data-force-hover="" />
            <RadioButton value="selected" label="Selected" />
          </RadioGroup>
          <RadioGroup aria-label="Focus state" defaultValue="focus">
            <RadioButton value="focus" label="Focus" data-force-focus="" />
            <RadioButton value="disabled" label="Disabled" isDisabled />
          </RadioGroup>
        </div>
      </div>
    </SectionCard>
  )
}

export function SliderSection(): ReactElement {
  return (
    <SectionCard
      id="slider"
      title="Slider"
      subtitle="components/ui-v2/slider.tsx. Horizontal floating value tip and vertical audio mixer faders (tabular-nums)."
    >
      <div className="flex flex-wrap items-end gap-12">
        <Specimen label="Default 70%">
          <div className="w-60">
            <Slider aria-label="Default volume" defaultValue={70} />
          </div>
        </Specimen>
        <Specimen label="Value tip">
          <div className="w-60 pt-9">
            <Slider aria-label="Volume with tip" defaultValue={45} labelPosition="top-floating" />
          </div>
        </Specimen>
        <Specimen label="Focus">
          <div className="w-60">
            <Slider aria-label="Focused slider" defaultValue={70} data-force-focus="" />
          </div>
        </Specimen>
        <Specimen label="Disabled">
          <div className="w-60">
            <Slider aria-label="Disabled slider" defaultValue={30} isDisabled />
          </div>
        </Specimen>
      </div>

      <hr className="h-px w-full border-0 bg-border-secondary" />

      <div className="flex flex-wrap items-end gap-10">
        <Specimen label="Master fader">
          <Fader label="Master" defaultValue={80} />
        </Specimen>
        <Specimen label="Deck 1 (focus)">
          <Fader label="Deck 1" defaultValue={65} data-force-focus="" />
        </Specimen>
        <Specimen label="Deck 2">
          <Fader label="Deck 2" defaultValue={40} />
        </Specimen>
        <Specimen label="Muted (disabled)">
          <Fader label="BGM" defaultValue={0} isDisabled />
        </Specimen>
      </div>
    </SectionCard>
  )
}

export function InputSection(): ReactElement {
  return (
    <SectionCard
      id="input"
      title="Input"
      subtitle="components/ui-v2/input.tsx, number-input.tsx, search-input.tsx, label.tsx, hint-text.tsx. Number with units/steppers and search with clear button or shortcut chip."
    >
      <div className="grid grid-cols-3 items-start gap-6">
        <Input
          label="Event name"
          defaultValue="Annual Leadership Summit 2026"
          hint="Shown on Home and in the window title."
        />
        <Input
          label="Event name (hover)"
          defaultValue="Sunday service · Dec 14"
          data-force-hover=""
        />
        <Input
          label="Event name (focus)"
          defaultValue="Sunday service"
          hint="Press Enter to save."
          data-force-focus=""
        />

        <Input
          label="Page address"
          defaultValue="https://"
          errorText="Enter a full web address, starting with https://."
        />
        <Input label="Event name (disabled)" defaultValue="Sunday service" isDisabled />
        <Input label="Placeholder" placeholder="Name this event" />
      </div>

      <hr className="h-px w-full border-0 bg-border-secondary" />

      <div className="grid grid-cols-3 items-start gap-6">
        <NumberInput
          label="Width"
          defaultValue={1920}
          unit="px"
          showStepper={false}
          formatOptions={{ useGrouping: false }}
        />
        <NumberInput
          label="Height"
          defaultValue={1080}
          unit="px"
          showStepper={false}
          data-force-focus=""
          formatOptions={{ useGrouping: false }}
        />
        <NumberInput
          label="Frame rate"
          defaultValue={60}
          unit="fps"
          showStepper={false}
          formatOptions={{ useGrouping: false }}
        />

        <NumberInput
          label="Slide delay (stepper)"
          defaultValue={5}
          minValue={0}
          maxValue={60}
          unit="s"
          orientation="vertical"
        />
        <NumberInput
          label="Volume boost (horizontal)"
          defaultValue={100}
          minValue={0}
          maxValue={200}
          step={5}
          orientation="horizontal"
        />
        <Input
          label="Stream URL (icon + action)"
          icon={Globe}
          defaultValue="omt://bridgecast-main"
          trailingAction={
            <Button size="xs" color="tertiary" iconLeading={Copy} aria-label="Copy stream URL" />
          }
        />
      </div>

      <hr className="h-px w-full border-0 bg-border-secondary" />

      <div className="grid grid-cols-3 items-start gap-6">
        <SearchInput label="Search events" placeholder="Search events" shortcut="⌘/" />
        <SearchInput
          label="Search (focus)"
          defaultValue="leadership"
          shortcut="⌘/"
          data-force-focus=""
        />
        <SearchInput label="Search (small)" size="sm" placeholder="Search decks" />
      </div>
    </SectionCard>
  )
}

export function SelectSection(): ReactElement {
  return (
    <SectionCard
      id="select"
      title="Select"
      subtitle="components/ui-v2/select.tsx. Trigger + popover list box with icon, supporting text, hover, focus ring, selected, and disabled rows."
    >
      <div className="grid grid-cols-4 items-start gap-6">
        <Select label="Output display" items={DISPLAY_ITEMS} defaultValue="hdmi-1">
          {(item) => <SelectItem {...item} />}
        </Select>

        <Select
          label="Output display (focus)"
          items={DISPLAY_ITEMS}
          defaultValue="hdmi-1"
          data-force-focus=""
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

        <div className="flex flex-col gap-1">
          <Select
            label="Output display (open)"
            items={DISPLAY_ITEMS}
            defaultValue="hdmi-1"
            data-force-focus=""
          >
            {(item) => <SelectItem {...item} />}
          </Select>

          <SelectListSurface>
            <AriaListBox
              aria-label="Output display options preview"
              selectionMode="single"
              defaultSelectedKeys={['hdmi-1']}
              className="outline-hidden"
            >
              <SelectItem
                id="hdmi-1"
                label="HDMI display 1"
                supportingText="1920×1080"
                icon={Monitor}
                data-force-selected=""
              />
              <SelectItem
                id="hdmi-2"
                label="HDMI display 2"
                supportingText="2560×1440"
                icon={Monitor}
                data-force-hover=""
              />
              <SelectItem
                id="builtin"
                label="Built-in display"
                supportingText="1920×1200"
                icon={Monitor}
              />
              <SelectItem
                id="window"
                label="Window on this screen"
                icon={Desktop}
                data-force-focus=""
              />
              <SelectItem
                id="remote"
                label="Remote display"
                supportingText="Not connected"
                icon={Television}
                isDisabled
              />
            </AriaListBox>
          </SelectListSurface>
        </div>
      </div>
    </SectionCard>
  )
}

export function DropdownSection(): ReactElement {
  return (
    <SectionCard
      id="dropdown"
      title="Dropdown menu"
      subtitle="components/ui-v2/dropdown.tsx. Deck menu with trigger, focus and hover rows, section header, separator, selected option, and destructive item."
    >
      <div className="flex flex-wrap items-start gap-10">
        <Specimen label="Deck menu">
          <Dropdown.MenuSurface>
            <Dropdown.Menu aria-label="Deck actions">
              <Dropdown.Item
                id="rename"
                label="Rename"
                icon={PencilSimple}
                addon="F2"
                data-force-focus=""
              />
              <Dropdown.Item
                id="up"
                label="Move up"
                icon={ArrowUp}
                addon="Alt+↑"
                data-force-hover=""
              />
              <Dropdown.Item id="down" label="Move down" icon={ArrowDown} addon="Alt+↓" />
              <Dropdown.Separator />
              <Dropdown.Item id="sound" label="Sound..." icon={SpeakerHigh} />
              <Dropdown.Separator />
              <Dropdown.Section>
                <Dropdown.SectionHeader>Display mode</Dropdown.SectionHeader>
                <Dropdown.Item id="fit" label="Fit" icon={ArrowsIn} isSelected />
                <Dropdown.Item id="fill" label="Fill" icon={ArrowsOut} />
                <Dropdown.Item id="stretch" label="Stretch" icon={ArrowsHorizontal} />
              </Dropdown.Section>
              <Dropdown.Separator />
              <Dropdown.Item id="remove" label="Remove deck..." icon={Trash} isDestructive />
            </Dropdown.Menu>
          </Dropdown.MenuSurface>
        </Specimen>

        <Specimen label="Disabled items (first deck)">
          <Dropdown.MenuSurface>
            <Dropdown.Menu aria-label="Deck actions disabled preview">
              <Dropdown.Item id="rename" label="Rename" icon={PencilSimple} addon="F2" />
              <Dropdown.Item id="up" label="Move up" icon={ArrowUp} addon="Alt+↑" isDisabled />
              <Dropdown.Item id="down" label="Move down" icon={ArrowDown} addon="Alt+↓" />
              <Dropdown.Separator />
              <Dropdown.Item id="sound" label="Sound..." icon={SpeakerHigh} isDisabled />
            </Dropdown.Menu>
          </Dropdown.MenuSurface>
        </Specimen>

        <Specimen label="Interactive trigger">
          <div className="flex items-center gap-3">
            <Dropdown.Root>
              <Button size="md" color="secondary" iconTrailing={DotsThree}>
                Deck actions
              </Button>
              <Dropdown.Popover>
                <Dropdown.Menu aria-label="Interactive deck menu">
                  <Dropdown.Item id="rename" label="Rename" icon={PencilSimple} addon="F2" />
                  <Dropdown.Item id="sound" label="Sound..." icon={SpeakerHigh} />
                  <Dropdown.Separator />
                  <Dropdown.Item id="remove" label="Remove deck..." icon={Trash} isDestructive />
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown.Root>

            <Dropdown.Root>
              <Dropdown.DotsButton aria-label="More options" />
              <Dropdown.Popover>
                <Dropdown.Menu aria-label="More options menu">
                  <Dropdown.Item id="rename" label="Rename" icon={PencilSimple} />
                  <Dropdown.Item id="remove" label="Remove" icon={Trash} isDestructive />
                </Dropdown.Menu>
              </Dropdown.Popover>
            </Dropdown.Root>
          </div>
        </Specimen>
      </div>
    </SectionCard>
  )
}
