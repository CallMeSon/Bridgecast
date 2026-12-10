import { AnimatePresence } from 'motion/react'
import { captureWarningText, type WebCaptureWarning } from '../../../shared/web'
import { AlertTriangle } from './icons'
import { BANNER_PLACE } from './ui-v2/patterns/alert'
import { MotionAlert } from './ui/motion'
import { BANNER } from './ui/motion-look'

/**
 * An output cannot capture the live web page or slide show and shows its still
 * instead (spec 6). Persistent while it lasts; ink, weight and an icon, never red.
 */
export function CaptureWarning({
  warnings,
  extra = []
}: {
  warnings: WebCaptureWarning[]
  /** Other web page warnings (a page window smaller than the canvas). */
  extra?: string[]
}): React.JSX.Element | null {
  const texts = [
    ...new Set(
      warnings
        .slice()
        .sort((a, b) => a.output.localeCompare(b.output))
        .map((w) => captureWarningText(w.output, w.kind === 'slides' ? 'slides' : 'web'))
    )
  ]
  const extraTexts = [...new Set(extra.filter(Boolean))]
  return (
    <AnimatePresence initial={false}>
      {(texts.length > 0 || extraTexts.length > 0) && (
        <MotionAlert
          key="capture-warning"
          {...BANNER}
          tone="warning"
          className={BANNER_PLACE}
          data-testid="capture-warning"
          icon={AlertTriangle}
          title={[...texts, ...extraTexts].map((t) => (
            <div key={t}>{t}</div>
          ))}
        />
      )}
    </AnimatePresence>
  )
}
