import type { ReactElement, ReactNode } from 'react'
import { Badge } from '../base/badges/badges'
import { cx } from '../cx'

/** Console density: standard at window width >= 1280 px, compact below (DESIGN.md). */
export type PanelSectionDensity = 'standard' | 'compact'

export interface PanelSectionProps {
  /** Section title (text sm 600, tertiary; text xs in compact density). */
  title: string
  /** Optional count shown as a small gray pill after the title. */
  count?: ReactNode
  /** Optional badge after the title (use instead of `count` for a status). */
  badge?: ReactNode
  /** Optional controls on the right of the header (icon buttons, links). */
  actions?: ReactNode
  /** Section body. */
  children?: ReactNode
  /** Panel density: standard (>= 1280 px) or compact (< 1280 px). Defaults to standard. */
  density?: PanelSectionDensity
  /** Draw a top hairline separating this section from the content above it. */
  divider?: boolean
  /** Additional classes on the section root. */
  className?: string
  /** Additional classes on the body wrapper. */
  bodyClassName?: string
}

/**
 * Titled section inside a dock panel: a quiet 600-weight title with an optional
 * count, badge and right-side actions, then the body. Flat by design: no card,
 * ring or shadow (DESIGN.md "Panel style": no cards inside panels).
 *
 * Density follows the console rule (16 px panel inset standard, 12 px compact);
 * the Rounded/Square panel style only changes the dock group chrome, so it does
 * not change a section inside the panel.
 */
export function PanelSection({
  title,
  count,
  badge,
  actions,
  children,
  density = 'standard',
  divider = false,
  className,
  bodyClassName
}: PanelSectionProps): ReactElement {
  const compact = density === 'compact'

  return (
    <section
      data-density={density}
      className={cx(
        'flex min-w-0 flex-col gap-1.5',
        compact ? 'px-3 pt-1.5 pb-2' : 'px-4 pt-2 pb-3',
        divider && 'border-t border-secondary',
        className
      )}
    >
      <div className="flex min-h-5 items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-2">
          <h3
            className={cx(
              'm-0 truncate font-semibold text-tertiary',
              compact ? 'text-xs' : 'text-sm'
            )}
          >
            {title}
          </h3>
          {count != null && (
            <Badge size="sm" color="gray" className="tabular-nums">
              {count}
            </Badge>
          )}
          {badge}
        </div>
        {actions && <div className="flex flex-none items-center gap-1">{actions}</div>}
      </div>
      <div className={cx('min-w-0', bodyClassName)}>{children}</div>
    </section>
  )
}
