import type { ReactElement, Ref } from 'react'
import { Button as AriaButton, SearchField } from 'react-aria-components'
import { SearchLg, XClose } from '../../icons'
import { InputBase } from '../base/input/input'
import { cx } from '../cx'

export interface SearchBarProps {
  /** Accessible name; there is no visible label. */
  'aria-label': string
  placeholder?: string
  value?: string
  defaultValue?: string
  onChange?(value: string): void
  /** Shortcut chip (e.g. "/"), shown while the field is empty. */
  shortcut?: string
  /** The input itself, for a shortcut that focuses it. */
  ref?: Ref<HTMLInputElement>
  /** Width and placement; the field fills this box. */
  className?: string
  'data-testid'?: string
}

/**
 * Search field, 40px: icon, placeholder, shortcut chip and a clear button once it has text.
 * Escape clears it (react-aria SearchField); on an empty field Escape reaches the page.
 */
export function SearchBar({
  placeholder = 'Search',
  shortcut,
  ref,
  className,
  'data-testid': testId,
  ...props
}: SearchBarProps): ReactElement {
  return (
    <SearchField {...props} className={cx('group/search relative w-full', className)}>
      {({ isEmpty }) => (
        <>
          <InputBase
            ref={ref}
            size="md"
            type="search"
            icon={SearchLg}
            placeholder={placeholder}
            shortcut={isEmpty ? shortcut : undefined}
            autoComplete="off"
            data-testid={testId}
            // 1px brand border plus a soft 3px halo while focused.
            wrapperClassName="focus-within:ring-1 focus-within:ring-brand focus-within:outline-3 focus-within:outline-brand/20"
            inputClassName={cx(
              'py-2.5 text-sm [&::-webkit-search-cancel-button]:hidden',
              !isEmpty && 'pr-10'
            )}
          />
          {!isEmpty && (
            <AriaButton className="absolute top-1/2 right-2 flex size-6 -translate-y-1/2 cursor-pointer items-center justify-center rounded-md text-fg-quaternary outline-brand hover:bg-primary_hover hover:text-fg-quaternary_hover focus-visible:outline-2">
              <XClose aria-hidden="true" className="size-4" />
            </AriaButton>
          )}
        </>
      )}
    </SearchField>
  )
}
