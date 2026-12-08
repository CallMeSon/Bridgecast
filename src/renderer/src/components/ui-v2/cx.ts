import { extendTailwindMerge } from 'tailwind-merge'

const twMerge = extendTailwindMerge({
  extend: {
    theme: {
      text: [
        'display-xs',
        'display-sm',
        'display-md',
        'display-lg',
        'display-xl',
        'display-2xl'
      ]
    }
  }
})

/**
 * Merges class name segments using Untitled UI's `extendTailwindMerge` configuration so
 * verbatim CLI components (e.g. Tabs active border/text overrides) resolve conflicts cleanly.
 */
export function cx(...classes: (string | false | null | undefined)[]): string {
  return twMerge(classes)
}

/**
 * Identity helper matching Untitled UI's `sortCx` pattern for grouping static class maps.
 */
export function sortCx<T extends Record<string, unknown>>(classes: T): T {
  return classes
}
