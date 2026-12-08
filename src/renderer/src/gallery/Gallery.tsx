import {
  ArrowRight,
  CheckCircle,
  DotsThree,
  FolderOpen,
  Gear,
  List,
  Pause,
  Play,
  Plus,
  Power,
  SquaresFour,
  Stack,
  Trash,
  WarningCircle
} from '@phosphor-icons/react'
import { type ReactElement, useEffect, useState } from 'react'
import type { AccentId } from '../appearance'
import {
  Badge,
  BadgeWithButton,
  BadgeWithDot,
  BadgeWithIcon,
  StatusBadge,
  type BadgeColor,
  type StatusBadgeKind
} from '../components/ui-v2/badge'
import { STATUS_BADGE_KINDS } from '../components/ui-v2/badge-status'
import { Button, type ButtonColor, type ButtonSize } from '../components/ui-v2/button'
import { ButtonGroup, ButtonGroupItem } from '../components/ui-v2/button-group'
import { cx } from '../components/ui-v2/cx'
import {
  EmptyStateSection,
  FeaturedIconSection,
  ModalSection,
  NotificationSection,
  ProgressBarSection,
  TabsSection,
  TooltipSection
} from './FeedbackSections'
import { CheckboxSection } from './CheckboxSection'
import { DropdownSection } from './DropdownSection'
import { InputSection } from './InputSection'
import { RadioGroupSection } from './RadioGroupSection'
import { SelectSection } from './SelectSection'
import { SliderSection } from './SliderSection'
import { ToggleSection } from './ToggleSection'
import { IconsSection } from './IconsSection'

const ACCENT_PRESETS: readonly Exclude<AccentId, 'custom'>[] = [
  'orange',
  'violet',
  'blue',
  'rose',
  'sand'
]

const BUTTON_SIZES: readonly ButtonSize[] = ['xs', 'sm', 'md', 'lg', 'xl']

const BADGE_COLORS: readonly { color: BadgeColor; label: string }[] = [
  { color: 'gray', label: 'Gray' },
  { color: 'brand', label: 'Brand' },
  { color: 'error', label: 'Error' },
  { color: 'warning', label: 'Warning' },
  { color: 'success', label: 'Success' },
  { color: 'blue', label: 'Blue' }
]

const STATUS_MD_SAMPLE: readonly StatusBadgeKind[] = [
  'live',
  'next',
  'frozen',
  'standby',
  'ready',
  'hold',
  'error'
]

interface ButtonMatrixRow {
  label: string
  color: ButtonColor
  text: string
  iconLeading?: typeof FolderOpen
  iconTrailing?: typeof ArrowRight
}

const BUTTON_MATRIX_ROWS: readonly ButtonMatrixRow[] = [
  { label: 'Primary', color: 'primary', text: 'Open console' },
  { label: 'Secondary', color: 'secondary', text: 'Open another', iconLeading: FolderOpen },
  { label: 'Tertiary', color: 'tertiary', text: 'Cancel' },
  { label: 'Destructive', color: 'primary-destructive', text: 'Off air', iconLeading: Power },
  {
    label: 'Destructive secondary',
    color: 'secondary-destructive',
    text: 'Remove deck',
    iconLeading: Trash
  },
  { label: 'Destructive tertiary', color: 'tertiary-destructive', text: 'Clear slides' },
  { label: 'Link', color: 'link-color', text: 'Learn more', iconTrailing: ArrowRight },
  { label: 'Link gray', color: 'link-gray', text: 'Skip' },
  { label: 'Link destructive', color: 'link-destructive', text: 'Delete event' }
]

function SectionCard({
  id,
  title,
  subtitle,
  children
}: {
  id: string
  title: string
  subtitle: string
  children: React.ReactNode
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

function Specimen({ label, children }: { label: string; children: React.ReactNode }): ReactElement {
  return (
    <div className="flex flex-col items-start gap-2">
      {children}
      <span className="text-xs font-medium text-tertiary">{label}</span>
    </div>
  )
}

function ButtonsSection(): ReactElement {
  return (
    <SectionCard
      id="button"
      title="Buttons"
      subtitle="components/ui-v2/button.tsx. Sizes xs to xl, skeuomorphic primary and secondary. Key hint chip."
    >
      <div className="grid grid-cols-[140px_repeat(6,minmax(0,1fr))] items-center gap-x-3 gap-y-3.5">
        <div />
        <span className="text-xs font-medium text-tertiary">Default</span>
        <span className="text-xs font-medium text-tertiary">Hover</span>
        <span className="text-xs font-medium text-tertiary">Focus</span>
        <span className="text-xs font-medium text-tertiary">Pressed</span>
        <span className="text-xs font-medium text-tertiary">Disabled</span>
        <span className="text-xs font-medium text-tertiary">Loading</span>

        {BUTTON_MATRIX_ROWS.map((row) => (
          <div key={row.color} className="contents">
            <span className="text-sm font-medium text-secondary">{row.label}</span>
            <div>
              <Button
                size="md"
                color={row.color}
                iconLeading={row.iconLeading}
                iconTrailing={row.iconTrailing}
              >
                {row.text}
              </Button>
            </div>
            <div>
              <Button
                size="md"
                color={row.color}
                iconLeading={row.iconLeading}
                iconTrailing={row.iconTrailing}
                data-force-hover=""
              >
                {row.text}
              </Button>
            </div>
            <div>
              <Button
                size="md"
                color={row.color}
                iconLeading={row.iconLeading}
                iconTrailing={row.iconTrailing}
                data-force-focus=""
              >
                {row.text}
              </Button>
            </div>
            <div>
              <Button
                size="md"
                color={row.color}
                iconLeading={row.iconLeading}
                iconTrailing={row.iconTrailing}
                data-force-pressed=""
              >
                {row.text}
              </Button>
            </div>
            <div>
              <Button
                size="md"
                color={row.color}
                iconLeading={row.iconLeading}
                iconTrailing={row.iconTrailing}
                isDisabled
              >
                {row.text}
              </Button>
            </div>
            <div>
              <Button
                size="md"
                color={row.color}
                iconLeading={row.iconLeading}
                iconTrailing={row.iconTrailing}
                isLoading
              >
                {row.text}
              </Button>
            </div>
          </div>
        ))}
      </div>

      <hr className="h-px w-full border-0 bg-border-secondary" />

      <div className="flex flex-wrap items-end gap-6">
        {BUTTON_SIZES.map((sz) => (
          <Specimen key={sz} label={sz}>
            <Button size={sz} color="primary" iconLeading={Play}>
              Take
            </Button>
          </Specimen>
        ))}
      </div>

      <div className="flex flex-wrap items-end gap-6">
        <Specimen label="Icon only">
          <Button size="md" color="secondary" iconLeading={Gear} aria-label="Settings" />
        </Specimen>
        <Specimen label="Hover">
          <Button
            size="md"
            color="secondary"
            iconLeading={Gear}
            aria-label="Settings"
            data-force-hover=""
          />
        </Specimen>
        <Specimen label="Focus">
          <Button
            size="md"
            color="tertiary"
            iconLeading={DotsThree}
            aria-label="More"
            data-force-focus=""
          />
        </Specimen>
        <Specimen label="Pressed">
          <Button
            size="md"
            color="secondary"
            iconLeading={Gear}
            aria-label="Settings"
            data-force-pressed=""
          />
        </Specimen>
        <Specimen label="Disabled">
          <Button size="md" color="secondary" iconLeading={Gear} aria-label="Settings" isDisabled />
        </Specimen>
        <Specimen label="Tertiary">
          <Button size="md" color="tertiary" iconLeading={DotsThree} aria-label="More" />
        </Specimen>
        <Specimen label="xs icon">
          <Button size="xs" color="secondary" iconLeading={Plus} aria-label="Add panel" />
        </Specimen>
      </div>

      <div className="flex flex-wrap items-end gap-6">
        <Specimen label="Primary + key hint">
          <Button size="md" color="primary" keyHint="Enter">
            Open console
          </Button>
        </Specimen>
        <Specimen label="Back to console">
          <Button size="md" color="primary" keyHint="Esc">
            Back to console
          </Button>
        </Specimen>
        <Specimen label="Off air">
          <Button size="md" color="primary-destructive" iconLeading={Power} keyHint="B">
            Off air
          </Button>
        </Specimen>
        <Specimen label="Secondary">
          <Button size="md" color="secondary" iconLeading={Plus} keyHint="N">
            New event
          </Button>
        </Specimen>
        <Specimen label="Loading + text">
          <Button size="md" color="primary" isLoading showTextWhileLoading>
            Importing
          </Button>
        </Specimen>
      </div>
    </SectionCard>
  )
}

function ButtonGroupSection(): ReactElement {
  return (
    <SectionCard
      id="button-group"
      title="Button group"
      subtitle="components/ui-v2/button-group.tsx. Display mode (single selection), text and icon items."
    >
      <div className="flex flex-wrap items-end gap-8">
        <Specimen label="Default (Fit selected)">
          <ButtonGroup defaultSelectedKeys={['fit']} disallowEmptySelection>
            <ButtonGroupItem id="fit">Fit</ButtonGroupItem>
            <ButtonGroupItem id="fill">Fill</ButtonGroupItem>
            <ButtonGroupItem id="stretch">Stretch</ButtonGroupItem>
          </ButtonGroup>
        </Specimen>

        <Specimen label="Hover on Fill">
          <ButtonGroup defaultSelectedKeys={['fit']} disallowEmptySelection>
            <ButtonGroupItem id="fit">Fit</ButtonGroupItem>
            <ButtonGroupItem id="fill" data-force-hover="">
              Fill
            </ButtonGroupItem>
            <ButtonGroupItem id="stretch">Stretch</ButtonGroupItem>
          </ButtonGroup>
        </Specimen>

        <Specimen label="Selected Stretch">
          <ButtonGroup defaultSelectedKeys={['stretch']} disallowEmptySelection>
            <ButtonGroupItem id="fit">Fit</ButtonGroupItem>
            <ButtonGroupItem id="fill">Fill</ButtonGroupItem>
            <ButtonGroupItem id="stretch">Stretch</ButtonGroupItem>
          </ButtonGroup>
        </Specimen>

        <Specimen label="Focus">
          <ButtonGroup defaultSelectedKeys={['fill']} disallowEmptySelection>
            <ButtonGroupItem id="fit">Fit</ButtonGroupItem>
            <ButtonGroupItem id="fill" data-force-focus="">
              Fill
            </ButtonGroupItem>
            <ButtonGroupItem id="stretch">Stretch</ButtonGroupItem>
          </ButtonGroup>
        </Specimen>

        <Specimen label="Pressed">
          <ButtonGroup defaultSelectedKeys={['fit']} disallowEmptySelection>
            <ButtonGroupItem id="fit">Fit</ButtonGroupItem>
            <ButtonGroupItem id="fill" data-force-pressed="">
              Fill
            </ButtonGroupItem>
            <ButtonGroupItem id="stretch">Stretch</ButtonGroupItem>
          </ButtonGroup>
        </Specimen>

        <Specimen label="Disabled">
          <ButtonGroup defaultSelectedKeys={['fit']} isDisabled>
            <ButtonGroupItem id="fit">Fit</ButtonGroupItem>
            <ButtonGroupItem id="fill">Fill</ButtonGroupItem>
            <ButtonGroupItem id="stretch">Stretch</ButtonGroupItem>
          </ButtonGroup>
        </Specimen>

        <Specimen label="Icon group">
          <ButtonGroup size="md" defaultSelectedKeys={['grid']} disallowEmptySelection>
            <ButtonGroupItem id="grid" iconLeading={SquaresFour} aria-label="Grid" />
            <ButtonGroupItem id="list" iconLeading={List} aria-label="List" />
            <ButtonGroupItem id="strip" iconLeading={Stack} aria-label="Strip" />
          </ButtonGroup>
        </Specimen>
      </div>

      <div className="flex flex-wrap items-end gap-8">
        {(['sm', 'md', 'lg'] as const).map((sz) => (
          <Specimen key={sz} label={`Size ${sz}`}>
            <ButtonGroup size={sz} defaultSelectedKeys={['fit']} disallowEmptySelection>
              <ButtonGroupItem id="fit">Fit</ButtonGroupItem>
              <ButtonGroupItem id="fill">Fill</ButtonGroupItem>
              <ButtonGroupItem id="stretch">Stretch</ButtonGroupItem>
            </ButtonGroup>
          </Specimen>
        ))}
      </div>
    </SectionCard>
  )
}

function BadgeSection(): ReactElement {
  return (
    <SectionCard
      id="badge"
      title="Badge"
      subtitle="components/ui-v2/badge.tsx. pill-color, color and modern types; StatusBadge uses BadgeWithIcon (pill-color) with Phosphor icons; no solid LIVE pill."
    >
      <div className="flex flex-col gap-5">
        <div className="flex flex-wrap items-end gap-6">
          {BADGE_COLORS.map(({ color, label }) => (
            <Specimen key={color} label={color}>
              <Badge color={color}>{label}</Badge>
            </Specimen>
          ))}
        </div>

        <div className="flex flex-wrap items-end gap-10">
          <Specimen label="Sizes">
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge size="sm" color="success">
                Ready
              </Badge>
              <Badge size="md" color="success">
                Ready
              </Badge>
              <Badge size="lg" color="success">
                Ready
              </Badge>
            </div>
          </Specimen>

          <Specimen label="Badge shape">
            <div className="flex flex-wrap items-center gap-2.5">
              <Badge type="color" color="success">
                Ready
              </Badge>
              <Badge type="modern" color="gray">
                Modern
              </Badge>
            </div>
          </Specimen>

          <Specimen label="With dot">
            <div className="flex flex-wrap items-center gap-2.5">
              <BadgeWithDot color="brand">LIVE</BadgeWithDot>
              <BadgeWithDot color="success">Ready</BadgeWithDot>
              <BadgeWithDot color="warning">HOLD</BadgeWithDot>
            </div>
          </Specimen>

          <Specimen label="With icon">
            <div className="flex flex-wrap items-center gap-2.5">
              <BadgeWithIcon color="success" iconLeading={CheckCircle}>
                Connected
              </BadgeWithIcon>
              <BadgeWithIcon color="warning" iconLeading={Pause}>
                HOLD
              </BadgeWithIcon>
              <BadgeWithIcon color="error" iconLeading={WarningCircle}>
                Error
              </BadgeWithIcon>
            </div>
          </Specimen>

          <Specimen label="With button">
            <div className="flex flex-wrap items-center gap-2.5">
              <BadgeWithButton color="gray" buttonLabel="Remove tag">
                HDMI 1
              </BadgeWithButton>
            </div>
          </Specimen>
        </div>

        <Specimen label="Status badges (pill-color with leading icon: sm in dense rows, md in titles)">
          <div className="flex flex-wrap items-center gap-2.5">
            {STATUS_BADGE_KINDS.map((status) => (
              <StatusBadge key={status} status={status} size="sm" />
            ))}
          </div>
        </Specimen>

        <Specimen label="Same, md">
          <div className="flex flex-wrap items-center gap-2.5">
            {STATUS_MD_SAMPLE.map((status) => (
              <StatusBadge key={status} status={status} size="md" />
            ))}
          </div>
        </Specimen>
      </div>
    </SectionCard>
  )
}

function ThemeColumn({
  theme,
  accent
}: {
  theme: 'light' | 'dark'
  accent: Exclude<AccentId, 'custom'>
}): ReactElement {
  return (
    <div
      data-theme={theme}
      data-accent={accent}
      data-gallery-column={theme}
      className="flex min-w-0 flex-col gap-6 bg-secondary_alt p-8 text-primary antialiased"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="m-0 text-display-sm font-semibold text-primary">Components, {theme}</h1>
          <p className="m-0 text-md text-tertiary">
            Untitled UI React (free, MIT) on react-aria-components, accent: {accent}. Phosphor
            icons.
          </p>
        </div>
        <Badge color="brand">Untitled UI v2 · {theme}</Badge>
      </div>

      <ButtonsSection />
      <ButtonGroupSection />
      <ToggleSection />
      <CheckboxSection />
      <RadioGroupSection />
      <SliderSection />
      <InputSection />
      <SelectSection />
      <DropdownSection />
      <TabsSection />
      <BadgeSection />
      <TooltipSection />
      <NotificationSection />
      <ModalSection />
      <ProgressBarSection />
      <FeaturedIconSection />
      <EmptyStateSection />
      <IconsSection />
    </div>
  )
}

export default function Gallery(): ReactElement {
  const [accent, setAccent] = useState<Exclude<AccentId, 'custom'>>('orange')
  const [layout, setLayout] = useState<'both' | 'light' | 'dark'>('both')

  useEffect(() => {
    document.documentElement.dataset.accent = accent
    return () => {
      delete document.documentElement.dataset.accent
    }
  }, [accent])

  return (
    <div
      data-testid="ui-v2-gallery-root"
      data-gallery-sentinel="BRIDGECAST_UI_V2_GALLERY_DEV_ONLY"
      className="h-screen overflow-y-auto bg-secondary_alt font-body text-primary"
    >
      <header className="flex flex-wrap items-center justify-between gap-4 border-b border-secondary bg-bg-primary px-6 py-3">
        <div className="flex items-center gap-3">
          <span className="text-md font-semibold text-primary">
            Bridgecast UI v2 — Component Gallery
          </span>
          <Badge size="sm" color="brand">
            Dev only
          </Badge>
        </div>

        <div className="flex flex-wrap items-center gap-4">
          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-tertiary">Accent</span>
            <ButtonGroup
              size="sm"
              aria-label="Accent preset"
              selectedKeys={[accent]}
              disallowEmptySelection
              onSelectionChange={(keys) => {
                const next = Array.from(keys)[0] as Exclude<AccentId, 'custom'> | undefined
                if (next) setAccent(next)
              }}
            >
              {ACCENT_PRESETS.map((id) => (
                <ButtonGroupItem key={id} id={id} data-accent-option={id}>
                  {id[0].toUpperCase() + id.slice(1)}
                </ButtonGroupItem>
              ))}
            </ButtonGroup>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-tertiary">Theme</span>
            <ButtonGroup
              size="sm"
              aria-label="Gallery columns"
              selectedKeys={[layout]}
              disallowEmptySelection
              onSelectionChange={(keys) => {
                const next = Array.from(keys)[0] as 'both' | 'light' | 'dark' | undefined
                if (next) setLayout(next)
              }}
            >
              <ButtonGroupItem id="both">Side by side</ButtonGroupItem>
              <ButtonGroupItem id="light">Light</ButtonGroupItem>
              <ButtonGroupItem id="dark">Dark</ButtonGroupItem>
            </ButtonGroup>
          </div>
        </div>
      </header>

      <main
        className={cx(
          'grid items-start',
          layout === 'both' ? 'grid-cols-2 divide-x divide-secondary' : 'grid-cols-1'
        )}
      >
        {(layout === 'both' || layout === 'light') && <ThemeColumn theme="light" accent={accent} />}
        {(layout === 'both' || layout === 'dark') && <ThemeColumn theme="dark" accent={accent} />}
      </main>
    </div>
  )
}
