import { LazyMotion, MotionConfig, domMax } from 'motion/react'
import * as m from 'motion/react-m'
import { Notification } from '../ui-v2/notification'
import { Alert } from '../ui-v2/patterns/alert'
import { EASE, MOTION_MS, useReducedMotion } from './motion-look'

/**
 * Motion for the thumb, the deck list and the banners, and nothing else. `strict` makes a
 * plain `motion.*` component throw, so the lazy bundle stays the only one. Reduced motion
 * (system or app) means no travel and a zero duration, so an element still ends in place.
 */
export function MotionProvider({ children }: { children: React.ReactNode }): React.JSX.Element {
  const off = useReducedMotion()
  return (
    <LazyMotion features={domMax} strict>
      <MotionConfig
        reducedMotion={off ? 'always' : 'never'}
        transition={{ duration: off ? 0 : MOTION_MS, ease: EASE }}
      >
        {children}
      </MotionConfig>
    </LazyMotion>
  )
}

/** An Alert that can enter and leave inside `AnimatePresence` without a wrapper (layout stays as is). */
export const MotionAlert = m.create(Alert)

export const MotionNotification = m.create(Notification)

export const MotionDiv = m.div
export { AnimatePresence } from 'motion/react'
