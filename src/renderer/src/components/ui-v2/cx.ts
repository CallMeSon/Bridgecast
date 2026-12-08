/**
 * Joins truthy class name segments into a single space-separated string.
 * Intentionally avoids tailwind-merge per UI v2 guidelines.
 */
export function cx(...classes: (string | false | null | undefined)[]): string {
  let out = ''
  for (const c of classes) {
    if (!c) continue
    const trimmed = c.trim()
    if (!trimmed) continue
    out = out ? `${out} ${trimmed}` : trimmed
  }
  return out
}

/**
 * Identity helper matching Untitled UI's `sortCx` pattern for grouping static class maps.
 */
export function sortCx<T extends Record<string, unknown>>(classes: T): T {
  return classes
}
