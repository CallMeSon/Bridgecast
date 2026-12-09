// The library Select (a button that opens a list) replaces the native <select>. These helpers
// give the same few moves the suites used: pick by value, read the options, read the choice.
// `trigger` is the button (the old select's test id or label now lands on it).

// A closed list stays in the body, hidden (Base UI keeps it to read labels): only an open one counts.
const LIST = '[data-slot=select-content][data-open]'

const list = (trigger) => trigger.page().locator(LIST)
const items = (trigger) => list(trigger).locator('[data-slot=select-item]')

async function open(trigger) {
  if ((await trigger.getAttribute('aria-expanded')) !== 'true') await trigger.click()
  await list(trigger).waitFor({ state: 'visible' })
}

async function close(trigger) {
  if ((await trigger.getAttribute('aria-expanded')) === 'true') {
    // Escape with focus still on the trigger would close the popover around the list too
    // (OutputMenu takes the key); wait until focus is inside the open list.
    await trigger
      .page()
      .waitForFunction(
        () => !!document.activeElement?.closest('[data-slot=select-content]'),
        null,
        {
          timeout: 2000
        }
      )
      .catch(() => {})
    await trigger.page().keyboard.press('Escape')
  }
  await list(trigger).waitFor({ state: 'detached' })
}

/** Opens the list and picks the option whose value is `value` ('' is the first "default"). */
export async function selectOption(trigger, value) {
  await open(trigger)
  await list(trigger).locator(`[data-slot=select-item][data-value="${value}"]`).click()
  await list(trigger).waitFor({ state: 'detached' })
}

/** Every option as { value, text, disabled }, in order. The list is closed again after. */
export async function optionList(trigger) {
  await open(trigger)
  const all = await items(trigger).evaluateAll((els) =>
    els.map((e) => ({
      value: e.getAttribute('data-value'),
      text: e.textContent.trim(),
      disabled: e.hasAttribute('data-disabled')
    }))
  )
  await close(trigger)
  return all
}

/** Waits until an option satisfies `test` (the list is filled by a later event). */
export async function waitForOption(trigger, test, timeout = 10_000, reopen = null) {
  const end = Date.now() + timeout
  for (;;) {
    // The popover around the select can close while it polls (CI); `reopen` brings it back.
    if (reopen && !(await trigger.isVisible().catch(() => false))) await reopen()
    const found = (await optionList(trigger)).find(test)
    if (found) return found
    if (Date.now() > end) throw new Error('option not found in the select')
    await trigger.page().waitForTimeout(150)
  }
}

/** The chosen value (the old select's inputValue). */
export const selectedValue = (trigger) => trigger.getAttribute('data-value')

/** The text shown for the choice (the old `option:checked` text). */
export const selectedText = async (trigger) => (await trigger.innerText()).trim()
