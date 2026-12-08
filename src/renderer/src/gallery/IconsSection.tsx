import type { ReactElement } from 'react'
import { CUSTOM_ICONS, UNTITLED_ICONS } from '../components/icons'

const PREVIEW_SIZES = [16, 20, 24] as const

export function IconsSection(): ReactElement {
  const untitledEntries = Object.entries(UNTITLED_ICONS).sort(([a], [b]) => a.localeCompare(b))

  return (
    <section
      data-gallery-section="icons"
      className="flex flex-col gap-5 rounded-xl bg-primary_alt p-6 shadow-xs ring-1 ring-secondary_alt ring-inset"
    >
      <div className="flex flex-col gap-0.5">
        <h2 className="m-0 text-lg font-semibold text-primary">Icons</h2>
        <p className="m-0 text-sm text-tertiary">
          components/icons/index.ts. @untitledui/icons free set at 16, 20 and 24 px (
          {untitledEntries.length} icons).
        </p>
      </div>

      <div className="grid grid-cols-8 gap-2">
        {untitledEntries.map(([name, Icon]) => (
          <div
            key={name}
            className="flex flex-col gap-1.5 rounded-lg border border-secondary bg-secondary_alt p-2.5"
          >
            <div className="flex items-end gap-2.5 text-fg-secondary">
              {PREVIEW_SIZES.map((size) => (
                <div key={size} className="flex flex-col items-center gap-0.5">
                  <Icon size={size} aria-hidden="true" />
                  <span className="text-xs text-tertiary">{size}</span>
                </div>
              ))}
            </div>
            <span className="truncate text-xs font-medium text-secondary">{name}</span>
          </div>
        ))}
      </div>

      <div className="flex flex-col gap-3 border-t border-secondary pt-4">
        <h3 className="m-0 text-sm font-semibold text-primary">Custom icons</h3>
        {CUSTOM_ICONS.length === 0 ? (
          <p className="m-0 text-xs text-tertiary">
            None yet. Custom SVGs in components/icons/custom/ appear here next to their nearest
            Untitled neighbour at 16, 20 and 24 px.
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-3">
            {CUSTOM_ICONS.map(({ name, component: CustomIcon, nearestUntitled }) => {
              const NeighbourIcon = UNTITLED_ICONS[nearestUntitled]
              return (
                <div
                  key={name}
                  className="flex items-center justify-between gap-4 rounded-lg border border-secondary bg-secondary_alt p-3"
                >
                  <div className="flex flex-col gap-2">
                    <span className="text-xs font-medium text-primary">{name} (custom)</span>
                    <div className="flex items-end gap-3 text-fg-secondary">
                      {PREVIEW_SIZES.map((size) => (
                        <div key={size} className="flex flex-col items-center gap-1">
                          <CustomIcon size={size} aria-hidden="true" />
                          <span className="text-xs text-quaternary">{size}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                  {NeighbourIcon && (
                    <div className="flex flex-col gap-2 border-l border-secondary pl-4">
                      <span className="text-xs font-medium text-tertiary">
                        {nearestUntitled} (Untitled)
                      </span>
                      <div className="flex items-end gap-3 text-fg-secondary">
                        {PREVIEW_SIZES.map((size) => (
                          <div key={size} className="flex flex-col items-center gap-1">
                            <NeighbourIcon size={size} aria-hidden="true" />
                            <span className="text-xs text-quaternary">{size}</span>
                          </div>
                        ))}
                      </div>
                    </div>
                  )}
                </div>
              )
            })}
          </div>
        )}
      </div>
    </section>
  )
}
