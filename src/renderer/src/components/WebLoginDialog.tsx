import { useCallback, useEffect, useRef, useState } from 'react'
import { BrandMark } from './BrandMark'
import { GoogleLogo } from './GoogleLogo'
import { XClose } from './icons'
import { Button } from './ui-v2/base/buttons/button'
import { Dialog, DialogContent, DialogDescription, DialogTitle } from './ui-v2/bridgecast/dialog'
import { FeaturedIcon } from './ui-v2/foundations/featured-icon/featured-icon'

type Step = 'start' | 'waiting' | 'closed' | 'failed'

const ERRORS: Partial<Record<Step, string>> = {
  closed: 'The browser was closed before the login was finished.',
  failed: 'The browser could not open. Try again.'
}

interface Props {
  /** Opens the browser window, or brings it to the front. */
  onOpenBrowser(): Promise<void>
  /** Closes the browser window of a login that has not finished. */
  onCloseBrowser(): void
  onLoginEnded(cb: (finished: boolean) => void): () => void
  onClose(): void
  /** Where the focus goes when the pop-up is gone. */
  finalFocus(): HTMLElement | null
}

/**
 * The login pop-up of a new account: "Sign in with Google" opens the browser window, and the pop-up
 * closes by itself when the login there is finished.
 */
export function WebLoginDialog({
  onOpenBrowser,
  onCloseBrowser,
  onLoginEnded,
  onClose,
  finalFocus
}: Props): React.JSX.Element {
  const [step, setStep] = useState<Step>('start')
  const body = useRef<HTMLDivElement>(null)
  const waiting = step === 'waiting'
  // The one button of the step that can be pressed.
  const main = useCallback(
    () => body.current?.querySelector<HTMLButtonElement>('button:not(:disabled)'),
    []
  )

  useEffect(() => {
    main()?.focus()
  }, [main, step])

  useEffect(() => {
    if (!waiting) return
    return onLoginEnded((finished) => (finished ? onClose() : setStep('closed')))
  }, [waiting, onLoginEnded, onClose])

  const open = (): void => {
    setStep('waiting')
    onOpenBrowser().catch(() => setStep('failed'))
  }

  const close = (): void => {
    if (waiting) onCloseBrowser()
    onClose()
  }

  const error = ERRORS[step]

  return (
    <Dialog
      open
      onOpenChange={(_, reason) => {
        if (reason === 'outside' && waiting) return
        close()
      }}
    >
      <DialogContent
        className="max-w-100"
        initialFocus={main}
        finalFocus={finalFocus}
        data-testid="web-login-dialog"
      >
        <div className="relative flex flex-col items-center gap-6 p-6 text-center">
          <div className="flex flex-col items-center gap-4">
            <FeaturedIcon
              size="lg"
              theme="modern"
              color="gray"
              className="size-10 text-primary"
              icon={<BrandMark size={24} />}
            />
            <div className="flex flex-col gap-1">
              <DialogTitle>
                {waiting ? 'Finish in the browser' : 'Log in to your account'}
              </DialogTitle>
              <DialogDescription>
                {waiting
                  ? 'This window closes when you are logged in.'
                  : 'Google opens in a browser window.'}
              </DialogDescription>
            </div>
          </div>
          <div ref={body} className="flex w-full flex-col items-center gap-3">
            {error && (
              <p role="alert" className="m-0 text-sm text-error-primary">
                {error}
              </p>
            )}
            <Button
              size="md"
              color="secondary"
              className="w-full gap-2"
              iconLeading={GoogleLogo}
              isDisabled={waiting}
              onPress={open}
              data-testid="web-login-google"
            >
              {waiting ? 'Waiting for Google…' : 'Sign in with Google'}
            </Button>
            {waiting && (
              <Button size="md" color="tertiary" onPress={open} data-testid="web-login-again">
                Open the browser again
              </Button>
            )}
          </div>
          <Button
            size="sm"
            color="tertiary"
            iconLeading={XClose}
            aria-label="Close"
            className="absolute top-3 right-3"
            onPress={close}
            data-testid="web-login-close"
          />
        </div>
      </DialogContent>
    </Dialog>
  )
}
