import { type ReactElement, useEffect, useState } from 'react'
import type { AccentId, Density, PanelStyle } from '../appearance'
import { Badge } from '../components/ui-v2/base/badges/badges'
import { ButtonGroup, ButtonGroupItem } from '../components/ui-v2/base/button-group/button-group'
import { cx } from '../components/ui-v2/cx'
import { BadgeSection } from './BadgeSection'
import { ButtonGroupSection } from './ButtonGroupSection'
import { ButtonSection } from './ButtonSection'
import { CheckboxSection } from './CheckboxSection'
import { DropdownSection } from './DropdownSection'
import { EmptyStateSection } from './EmptyStateSection'
import { FeaturedIconSection } from './FeaturedIconSection'
import { InputSection } from './InputSection'
import { RadioGroupSection } from './RadioGroupSection'
import { SelectSection } from './SelectSection'
import { SliderSection } from './SliderSection'
import { ToggleSection } from './ToggleSection'
import { IconsSection } from './IconsSection'
import { ModalSection } from './ModalSection'
import { NotificationSection } from './NotificationSection'
import { PatternsSection } from './PatternsSection'
import { ProgressBarSection } from './ProgressBarSection'
import { TabsSection } from './TabsSection'
import { TooltipSection } from './TooltipSection'
import { ZoomToolbarSection } from './ZoomToolbarSection'
import { DockTabBarSection } from './DockTabBarSection'
import { DecksSection } from './DecksSection'
import { KvBlockSection } from './KvBlockSection'
import { HeaderChipsSection } from './HeaderChipsSection'
import { SlideStripSection } from './SlideStripSection'
import { UpNextSection } from './UpNextSection'

const ACCENT_PRESETS: readonly Exclude<AccentId, 'custom'>[] = [
  'orange',
  'violet',
  'blue',
  'rose',
  'sand'
]

function ThemeColumn({
  theme,
  accent,
  panelStyle,
  density
}: {
  theme: 'light' | 'dark'
  accent: Exclude<AccentId, 'custom'>
  panelStyle: PanelStyle
  density: Density
}): ReactElement {
  return (
    <div
      data-theme={theme}
      data-accent={accent}
      data-panel-style={panelStyle}
      data-density={density}
      data-gallery-column={theme}
      className="flex min-w-0 flex-col gap-6 bg-secondary_alt p-8 text-primary antialiased"
    >
      <div className="flex items-center justify-between gap-4">
        <div className="flex flex-col gap-1">
          <h1 className="m-0 text-display-sm font-semibold text-primary">Components, {theme}</h1>
          <p className="m-0 text-md text-tertiary">
            Untitled UI React (free, MIT) on react-aria-components, accent: {accent}, panel:{' '}
            {panelStyle}, density: {density}.
          </p>
        </div>
        <Badge color="brand">Untitled UI v2 · {theme}</Badge>
      </div>

      <ButtonSection />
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
      <PatternsSection />
      <IconsSection />
      <ZoomToolbarSection />
      <DockTabBarSection density={density} panelStyle={panelStyle} />
      <DecksSection density={density} panelStyle={panelStyle} />
      <KvBlockSection />
      <SlideStripSection />
      <HeaderChipsSection density={density} />
      <UpNextSection />
    </div>
  )
}

export default function Gallery(): ReactElement {
  const [accent, setAccent] = useState<Exclude<AccentId, 'custom'>>('orange')
  const [layout, setLayout] = useState<'both' | 'light' | 'dark'>('both')
  const [panelStyle, setPanelStyle] = useState<PanelStyle>('rounded')
  const [density, setDensity] = useState<Density>('standard')

  useEffect(() => {
    document.documentElement.dataset.accent = accent
    return () => {
      delete document.documentElement.dataset.accent
    }
  }, [accent])

  useEffect(() => {
    document.documentElement.dataset.panelStyle = panelStyle
    return () => {
      delete document.documentElement.dataset.panelStyle
    }
  }, [panelStyle])

  useEffect(() => {
    document.documentElement.dataset.density = density
    return () => {
      delete document.documentElement.dataset.density
    }
  }, [density])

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

          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-tertiary">Panel style</span>
            <ButtonGroup
              size="sm"
              aria-label="Panel style"
              selectedKeys={[panelStyle]}
              disallowEmptySelection
              onSelectionChange={(keys) => {
                const next = Array.from(keys)[0] as PanelStyle | undefined
                if (next) setPanelStyle(next)
              }}
            >
              <ButtonGroupItem id="rounded" data-panel-style-option="rounded">
                Rounded
              </ButtonGroupItem>
              <ButtonGroupItem id="square" data-panel-style-option="square">
                Square
              </ButtonGroupItem>
            </ButtonGroup>
          </div>

          <div className="flex items-center gap-2">
            <span className="text-xs font-medium text-tertiary">Density</span>
            <ButtonGroup
              size="sm"
              aria-label="Density"
              selectedKeys={[density]}
              disallowEmptySelection
              onSelectionChange={(keys) => {
                const next = Array.from(keys)[0] as Density | undefined
                if (next) setDensity(next)
              }}
            >
              <ButtonGroupItem id="standard" data-density-option="standard">
                Standard
              </ButtonGroupItem>
              <ButtonGroupItem id="compact" data-density-option="compact">
                Compact
              </ButtonGroupItem>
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
        {(layout === 'both' || layout === 'light') && (
          <ThemeColumn theme="light" accent={accent} panelStyle={panelStyle} density={density} />
        )}
        {(layout === 'both' || layout === 'dark') && (
          <ThemeColumn theme="dark" accent={accent} panelStyle={panelStyle} density={density} />
        )}
      </main>
    </div>
  )
}
