import { useEffect, useState } from 'react'
import type { WebChromeStatus } from '../../../shared/web'
import { errorMessage } from '../model'
import { AlertCircle, InfoCircle } from './icons'
import { Alert } from './ui-v2/patterns/alert'
import { Button } from './ui-v2/base/buttons/button'
import type { SettingsCard } from './settings-parts'
import { SwitchControl } from './ui-v2/bridgecast/settings-controls'

/**
 * Settings > Web pages (Linux only), as rows: host web decks in the PC's own Chrome, and sign in to Google
 * once in a Chrome window that is not automated. Off by default. The choice is read at start, so
 * a change waits for a restart and never touches a page on air.
 */
export function useWebChromeCards(): SettingsCard[] {
  const [status, setStatus] = useState<WebChromeStatus | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    window.api
      .webChromeStatus()
      // The first read is older than any event that came while it was on its way.
      .then((s) => live && setStatus((cur) => cur ?? s))
      .catch((e: unknown) => live && setError(errorMessage(e)))
    const off = window.api.onWebChromeStatus((s) => setStatus(s))
    return () => {
      live = false
      off()
    }
  }, [])

  if (!status?.supported) return []

  // The new status arrives as an event; the answer only says that the change went through.
  const run = async (act: () => Promise<WebChromeStatus>): Promise<void> => {
    setBusy(true)
    setError(null)
    try {
      await act()
    } catch (e) {
      setError(errorMessage(e))
    } finally {
      setBusy(false)
    }
  }

  const usable = status.enabled && !status.problem && status.browser !== null

  return [
    {
      testId: 'settings-chrome',
      rows: [
        {
          id: 'chrome-use',
          title: 'Use Chrome for web pages',
          description:
            'Runs web decks in Google Chrome on this PC, so sites that refuse embedded browsers and Sign in with Google work. Off uses the built-in browser.',
          control: (
            <SwitchControl
              labelledBy="set-chrome-use"
              checked={status.enabled}
              disabled={busy}
              onChange={(on) => void run(() => window.api.setWebChrome(on))}
              testId="settings-web-chrome"
            />
          ),
          below: (
            <>
              {status.enabled && status.problem && (
                <Alert
                  className="mt-4"
                  role="status"
                  data-testid="settings-chrome-problem"
                  icon={AlertCircle}
                  title={status.problem}
                />
              )}
              {status.restartNeeded && (
                <Alert
                  className="mt-4"
                  role="status"
                  data-testid="settings-chrome-restart"
                  icon={InfoCircle}
                  title="Applies the next time Bridgecast starts. Web pages on air are not changed."
                />
              )}
            </>
          )
        },
        ...(usable
          ? [
              {
                id: 'chrome-google',
                title: 'Google account',
                description: `Opens ${status.browser} with Bridgecast's own profile. Your personal Chrome profile is never used. Close the window when you are done; web pages then reuse the sign-in.`,
                control: (
                  <Button
                    size="sm"
                    color="secondary"
                    isDisabled={busy || status.signInOpen}
                    onPress={() => void run(() => window.api.signInGoogle())}
                    data-testid="settings-chrome-signin"
                  >
                    {status.signInOpen ? 'Window open' : 'Sign in to Google'}
                  </Button>
                )
              }
            ]
          : [])
      ],
      note: error && (
        <Alert role="alert" data-testid="settings-chrome-error" icon={AlertCircle} title={error} />
      )
    }
  ]
}
