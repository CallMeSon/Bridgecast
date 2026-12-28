// Page helpers both drivers use.

/** The page of an output window, told by its address: its document title is the console's. */
export function matchPageByTitle(pages, title) {
  if (title === 'Bridgecast HDMI') {
    return pages.find((p) => p.url().includes('#/output') && !p.url().includes('role=omt')) ?? null
  }
  if (title === 'Bridgecast OMT') {
    return pages.find((p) => p.url().includes('role=omt')) ?? null
  }
  return null
}

/**
 * Records each composited picture of `page` as a PNG until the returned function is called; `at` is
 * its time, as `Date.now()` counts.
 */
export async function castPage(page) {
  const cdp = await page.context().newCDPSession(page)
  const frames = []
  cdp.on('Page.screencastFrame', ({ data, sessionId, metadata }) => {
    frames.push(Object.assign(Buffer.from(data, 'base64'), { at: metadata.timestamp * 1000 }))
    cdp.send('Page.screencastFrameAck', { sessionId }).catch(() => {})
  })
  await cdp.send('Page.startScreencast', { format: 'png' })
  return async () => {
    await cdp.send('Page.stopScreencast')
    await cdp.detach()
    return frames
  }
}
