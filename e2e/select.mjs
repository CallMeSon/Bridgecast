// The library Select (a button that opens a list) replaces the native <select>. These helpers
// give the same few moves the suites used: pick by value, read the options, read the choice.
// `trigger` is the select's wrapper (test id, data-value) or its button (found by label).

// The list exists only while open.
const LIST = '[role=listbox]'

const list = (trigger) => trigger.page().locator(LIST)
const items = (trigger) => list(trigger).locator('[data-slot=select-item]')
const button = (trigger) => trigger.locator('xpath=descendant-or-self::button')

async function open(trigger) {
  if ((await button(trigger).getAttribute('aria-expanded', { timeout: 5000 })) !== 'true') {
    await button(trigger).click()
  }
  await list(trigger).waitFor({ state: 'visible' })
}

async function close(trigger) {
  if ((await button(trigger).getAttribute('aria-expanded')) === 'true') {
    // Escape sent from the trigger (or the page) also closes the output popover around the
    // list: OutputMenu takes that key there. From an item, the select owns it and only the
    // list closes, so the popover stays open for the next poll.
    const item = items(trigger).first()
    if (await item.count()) await item.press('Escape')
    else await trigger.page().keyboard.press('Escape')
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
  let lastError = null
  for (;;) {
    try {
      // The popover around the select can close while it polls (CI); `reopen` brings it back.
      if (reopen && !(await trigger.isVisible().catch(() => false))) await reopen()
      const found = (await optionList(trigger)).find(test)
      if (found) return found
    } catch (e) {
      // It closed between the check above and the read: reopen and poll again.
      if (!reopen) throw e
      lastError = e
      await reopen().catch(() => {})
    }
    if (Date.now() > end) {
      throw new Error(
        `option not found in the select${lastError ? ` (last error: ${lastError.message.split('\n')[0]})` : ''}`
      )
    }
    await trigger.page().waitForTimeout(150)
  }
}

/** The chosen value (the old select's inputValue). */
export const selectedValue = (trigger) =>
  trigger.evaluate((e) => e.closest('[data-slot=select-trigger]').getAttribute('data-value'))

/** The text shown for the choice (the old `option:checked` text). */
export const selectedText = async (trigger) => (await button(trigger).innerText()).trim()
