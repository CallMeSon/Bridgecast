import './styles/main.css'

import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { OutputView } from './OutputView'
import { PrepareView } from './PrepareView'
import { MotionProvider } from './components/ui/motion'
import { TooltipProvider } from './components/ui/tooltip'
import { installFocusRing, operatorWindows } from './operator-windows'
import {
  applyAppearance,
  applyReduceMotion,
  loadAccent,
  loadReduceMotion,
  loadThemePref
} from './theme'

// `#/output` is the HDMI Program window (see main/display-output.ts);
// `#/output?role=omt` is the offscreen OMT window (see main/omt-output.ts).
const [hashPath, hashQuery = ''] = window.location.hash.split('?')
const isOutput = hashPath === '#/output'
const query = new URLSearchParams(hashQuery)
const role = query.get('role') === 'omt' ? 'omt' : 'hdmi'
// `#/prepare?deck=<id>` is a web deck's Prepare window (see main/web/prepare-window.ts).
const prepareDeck = hashPath === '#/prepare' ? query.get('deck') : null
// `#/?skipHome=1` (PPT_SKIP_HOME=1, e2e only): the operator window opens on the console, not Home.
const skipHome = hashPath === '#/' && query.get('skipHome') === '1'
// `#/?skipTour=1` (PPT_OUTPUT_DUMP, e2e only): no first-run tour over the tests.
const skipTour = hashPath === '#/' && query.get('skipTour') === '1'

// Apply the saved appearance before the first paint (the OS theme is the default).
if (!isOutput) {
  applyAppearance(loadThemePref(), loadAccent())
  applyReduceMotion(loadReduceMotion())
}

// Operator only: the focus ring rules (see installFocusRing), on every operator window.
if (!isOutput && !prepareDeck) operatorWindows.each(installFocusRing)

// Temporary guard proof: a console.error in the Prepare window (no suite checks that window),
// so only the shared console guard can fail the run. Reverted right after CI goes red.
if (window.location.hash.startsWith('#/prepare')) setTimeout(() => console.error('guard proof'), 1000)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    {isOutput ? (
      <OutputView role={role} />
    ) : prepareDeck ? (
      <PrepareView deckId={prepareDeck} />
    ) : (
      <MotionProvider>
        <TooltipProvider>
          <App skipHome={skipHome} skipTour={skipTour} />
        </TooltipProvider>
      </MotionProvider>
    )}
  </StrictMode>
)
