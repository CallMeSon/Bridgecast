import { HEADER_BUTTONS, type HeaderButtonId } from '../../../shared/settings'
import { Dropdown } from './ui-v2/base/dropdown/dropdown'
import { HEADER_ICON, headerPressStart } from './ui-v2/bridgecast/header-press'
import { ButtonWithTooltip } from './ui-v2/button-with-tooltip'
import { cx } from './ui-v2/cx'
import { Sliders04 } from './icons'
import type { OutputSettingsState } from './useOutputSettings'

const NAMES: Record<HeaderButtonId, string> = {
  clicker: 'Clicker',
  hdmi: 'HDMI',
  omt: 'OMT',
  ndi: 'NDI',
  sound: 'Sound',
  canvas: 'Canvas'
}

/** Which of the console's header buttons show. Saved in settings.json. */
export function HeaderButtonsMenu({ out }: { out: OutputSettingsState }): React.JSX.Element {
  return (
    <Dropdown.Root>
      <ButtonWithTooltip
        size="sm"
        color="tertiary"
        iconLeading={Sliders04}
        aria-label="Header buttons"
        tooltip="Header buttons"
        tooltipPlacement="bottom"
        data-testid="header-buttons"
        className={cx(HEADER_ICON, 'size-9 p-0 hover:bg-secondary_hover')}
        onPressStart={headerPressStart}
      />
      <Dropdown.Popover placement="bottom end" className="w-48">
        {/* Space ticks a box here; it must not also step the Program. */}
        <div data-no-shortcuts="">
          <Dropdown.Menu
            aria-label="Header buttons"
            selectionMode="multiple"
            selectedKeys={HEADER_BUTTONS.filter((id) => !out.headerHidden.includes(id))}
            onSelectionChange={(keys) =>
              out.setHeaderHidden(HEADER_BUTTONS.filter((id) => keys !== 'all' && !keys.has(id)))
            }
          >
            {HEADER_BUTTONS.map((id) => (
              <Dropdown.Item key={id} id={id} textValue={NAMES[id]} selectionIndicator="checkbox">
                {NAMES[id]}
              </Dropdown.Item>
            ))}
          </Dropdown.Menu>
        </div>
      </Dropdown.Popover>
    </Dropdown.Root>
  )
}
