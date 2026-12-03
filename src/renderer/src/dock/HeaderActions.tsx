// The buttons at the right of a group's header, acting on the group's active panel: Pop out and
// Close in the main window, Dock back and Close in a pop-out. Program's group has none.
import { ArrowSquareInIcon, ArrowSquareOutIcon, XIcon } from '@phosphor-icons/react'
import type { IDockviewHeaderActionsProps } from 'dockview-react'
import { dockBack, keepSizes, popOut } from './popout-window'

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
    <button
      type="button"
      className="dock-act"
      aria-label={`${verb} ${title}`}
      title={`${verb} ${title}`}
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
  )

  return (
    <div className="dock-acts">
      {inPopout
        ? button(
            'Dock back',
            <ArrowSquareInIcon size={16} />,
            () => dockBack(containerApi, activePanel),
            'dock-back'
          )
        : button(
            'Pop out',
            <ArrowSquareOutIcon size={16} />,
            () => void popOut(containerApi, activePanel),
            'dock-pop-out'
          )}
      {button(
        'Close',
        <XIcon size={16} />,
        () => keepSizes(containerApi, () => activePanel.api.close()),
        'dock-close'
      )}
    </div>
  )
}
