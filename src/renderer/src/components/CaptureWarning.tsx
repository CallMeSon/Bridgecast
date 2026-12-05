import { CircleAlert } from 'lucide-react'
import { captureWarningText, type WebCaptureWarning } from '../../../shared/web'
import { AlertTitle } from './ui/alert'
import { AnimatePresence } from 'motion/react'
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
          variant="banner"
          className="action-error"
          role="alert"
          data-testid="capture-warning"
        >
          <CircleAlert className="ph" size={20} />
          <div className="txt">
            {texts.map((t) => (
              <AlertTitle key={t}>{t}</AlertTitle>
            ))}
            {extraTexts.map((t) => (
              <AlertTitle key={t}>{t}</AlertTitle>
            ))}
          </div>
        </MotionAlert>
      )}
    </AnimatePresence>
  )
}
