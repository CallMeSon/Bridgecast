import type { ReactElement, ReactNode } from 'react'
import { AlertCircle, AlertTriangle, CheckCircle, InfoCircle } from '../../icons'
import { cx } from '../cx'

export type PopStatusTone = 'ok' | 'off' | 'warn' | 'error'

const ICON = { ok: CheckCircle, off: InfoCircle, warn: AlertTriangle, error: AlertCircle }
const COLOR = {
  ok: 'text-fg-success-secondary',
  off: 'text-fg-quaternary',
  warn: 'text-fg-warning-secondary',
  error: 'text-fg-error-secondary'
}

export interface PopStatusProps {
  tone: PopStatusTone
  id?: string
  testId?: string
  /** `alert` for a failure the operator must read now; `status` otherwise. */
  role?: 'status' | 'alert'
  className?: string
  children: ReactNode
}

/**
 * One status line of an output popover (Header-Popovers board): a small icon in the tone and
 * the sentence beside it. The icon shape differs per tone, so the state never rests on colour.
 */
export function PopStatus({
  tone,
  id,
  testId,
  role = 'status',
  className,
  children
}: PopStatusProps): ReactElement {
  const Icon = ICON[tone]
  return (
    <p
      id={id}
      role={role}
      data-testid={testId}
      className={cx(
        'pop-status m-0 flex items-start gap-2 text-sm text-secondary',
        tone === 'warn' && 'warn',
        tone === 'error' && 'error',
        className
      )}
    >
      <Icon aria-hidden="true" className={cx('mt-0.5 size-4 shrink-0', COLOR[tone])} />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </p>
  )
}
