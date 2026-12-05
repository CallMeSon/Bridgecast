/**
 * The scrim, the centring grid and the box share one look. z 200 sits above dockview's sash (99);
 * the open animation is the old dialog's (scrim fades, box rises 8 px, 0.18 s) and is off under
 * Reduce motion.
 */
export const dialogLook = {
  backdrop:
    'fixed inset-0 z-[200] bg-[var(--scrim)] animate-in fade-in-0 duration-[180ms] ease-linear motion-reduce:animate-none [:root[data-reduce-motion]_&]:animate-none',
  viewport:
    'fixed inset-0 z-[200] grid grid-rows-[minmax(0,1fr)] place-items-center p-4 select-none',
  popup:
    'relative flex max-h-full w-[min(440px,100%)] flex-col gap-4 overflow-y-auto rounded-[var(--r-lg)] border border-[var(--line-hi)] bg-[var(--panel)] p-4 text-[var(--text)] shadow-[var(--pop-shadow)] outline-none animate-in fade-in-0 slide-in-from-bottom-2 duration-[180ms] ease-[cubic-bezier(0.16,1,0.3,1)] motion-reduce:animate-none [:root[data-reduce-motion]_&]:animate-none',
  popupLg: 'w-[min(560px,100%)] gap-0 overflow-hidden p-0'
}
