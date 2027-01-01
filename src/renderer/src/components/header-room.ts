/** The All open events button and its gap. */
const MORE = 36
/** The space between two tabs (.tabsbar). */
const TAB_GAP = 12

const moreSpace = (list: HTMLElement): number =>
  list.parentElement?.querySelector('[data-testid=tab-overflow]') ? MORE : 0

/**
 * True when the tabs do not fit their list. The All open events button is not counted: it goes
 * as soon as they fit without it. One pixel of slack for subpixel layout.
 */
export function listOverflows(list: HTMLElement): boolean {
  return list.scrollWidth > list.clientWidth + moreSpace(list) + 1
}

/**
 * Makes room for the event tabs' names, read before paint. The header says how tight it is in
 * `data-room`: "0" every word, "1" the output buttons lose theirs, "1 2" the canvas button its
 * number too. Only then the row scrolls.
 */
export function fitHeader(header: HTMLElement): void {
  const list = header.querySelector<HTMLElement>('.tabsbar')
  // Below 1024 px a select stands where the tabs were.
  if (!list) return header.removeAttribute('data-room')
  list.style.removeProperty('--tab-max')
  for (const room of ['0', '1', '1 2']) {
    header.dataset.room = room
    if (!listOverflows(list)) return
  }
  // It will scroll: no tab wider than half of what is left beside the button, so the chosen one
  // always fits next to the sticky on-air one.
  const width = list.clientWidth + moreSpace(list) - MORE
  list.style.setProperty('--tab-max', `${Math.floor((width - TAB_GAP) / 2)}px`)
}
