// The buttons at the right of a group's header, acting on the group's active panel: Pop out and
// Close in the main window, Dock back and Close in a pop-out. Program's group has none.
import { useLayoutEffect, useRef, useState } from 'react'
import { currentDeck } from '../model'
import { useConsole } from './ConsoleContext'
import { ArrowDownLeft, ArrowUpRight, XClose } from '../components/icons'
import type { IDockviewHeaderActionsProps } from 'dockview-react'
import { dockBack, keepSizes, popOut } from './popout-window'
import { Tip } from '../components/ui/tooltip'

/**
 * The Slide strip's deck name and slide count, drawn over the empty part of the tab row. It takes
 * no pointer events, so that part still drags the group; the count goes first, then the name.
 */
function StripInfo(): React.JSX.Element | null {
  const { strip } = useConsole()
  const ref = useRef<HTMLSpanElement>(null)
  const [width, setWidth] = useState(0)
  useLayoutEffect(() => {
    let frame = 0
    let observer: ResizeObserver | null = null
    const win = ref.current?.ownerDocument.defaultView ?? window
    // dockview attaches the header after this renders: look again until it is there.
    const attach = (): void => {
      const room = ref.current
        ?.closest('.dv-tabs-and-actions-container')
        ?.querySelector('.dv-void-container')
      if (!room) {
        frame = win.requestAnimationFrame(attach)
        return
      }
      observer = new ResizeObserver(() => setWidth(room.clientWidth))
      observer.observe(room)
    }
    attach()
    return () => {
      win.cancelAnimationFrame(frame)
      observer?.disconnect()
    }
  }, [])
  const deck = currentDeck(strip.decks, strip.state)
  if (!deck) return null
  const n = deck.slides.length
  return (
    <span ref={ref} className="dock-info" data-testid="strip-info" style={{ width }}>
      <span className="dn">{deck.name}</span>
      <span className="count">
        {deck.source === 'web' ? 'Web page' : `${n} ${n === 1 ? 'slide' : 'slides'}`}
      </span>
    </span>
  )
}

export function HeaderActions({
  activePanel,
  containerApi,
  group,
  api
}: IDockviewHeaderActionsProps): React.JSX.Element | null {
  if (!activePanel || group.panels.some((p) => p.id === 'program')) return null
  const title = activePanel.title ?? activePanel.id
  const inPopout = api.location.type === 'popout'

  const button = (
    verb: string,
    icon: React.ReactNode,
    run: () => void,
    testId: string
  ): React.JSX.Element => (
    <Tip content={`${verb} ${title}`} side="bottom">
      <button
        type="button"
        className="dock-act"
        aria-label={`${verb} ${title}`}
        data-testid={testId}
        // Enter and Space activate the button and nothing else: the shortcuts never see them.
        onKeyDown={(e) => {
          if (e.key === 'Enter' || e.key === ' ') e.stopPropagation()
        }}
        // A click leaves no focus behind (a later Space must still be Next).
        onMouseDown={(e) => e.preventDefault()}
        onClick={run}
      >
        {icon}
      </button>
    </Tip>
  )

  return (
    <div className="dock-acts">
      {activePanel.id === 'strip' && <StripInfo />}
      {inPopout
        ? button(
            'Dock back',
            <ArrowDownLeft size={16} />,
            () => dockBack(containerApi, activePanel),
            'dock-back'
          )
        : button(
            'Pop out',
            <ArrowUpRight size={16} />,
            () => void popOut(containerApi, activePanel),
            'dock-pop-out'
          )}
      {button(
        'Close',
        <XClose size={16} />,
        () => keepSizes(containerApi, () => activePanel.api.close()),
        'dock-close'
      )}
    </div>
  )
}
