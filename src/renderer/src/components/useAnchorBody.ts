import { useCallback, useState } from 'react'

/**
 * Where a dialog or popover portals to: the body of the window the anchor element is in, so
 * a dialog opened from a pop-out opens in the pop-out. Put `ref` on a hidden element next to the
 * portal; `body` is null for the first commit.
 */
export function useAnchorBody(): [ref: (el: HTMLElement | null) => void, body: HTMLElement | null] {
  const [body, setBody] = useState<HTMLElement | null>(null)
  const ref = useCallback((el: HTMLElement | null) => {
    if (el) setBody(el.ownerDocument.body)
  }, [])
  return [ref, body]
}
