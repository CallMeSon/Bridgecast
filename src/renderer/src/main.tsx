import '@fontsource-variable/inter'
import './styles/main.css'

import { IconContext } from '@phosphor-icons/react'
import { lazy, StrictMode, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import App from './App'
import { OutputView } from './OutputView'
import { PrepareView } from './PrepareView'
import { ICON_WEIGHT } from './components/icons'
import { MotionProvider } from './components/ui/motion'
import { TooltipProvider } from './components/ui/tooltip'
import { installFocusRing, operatorWindows } from './operator-windows'
import {
  applyAppearance,
  applyDensity,
  applyPanelStyle,
  applyReduceMotion,
  loadAccent,
  loadPanelStyle,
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
// `#gallery` (dev only): UI v2 component gallery, tree-shaken from production builds.
const isGallery = import.meta.env.DEV && hashPath === '#gallery'
const GalleryView = import.meta.env.DEV ? lazy(() => import('./gallery/Gallery')) : null

// Apply the saved appearance before the first paint (the OS theme is the default).
if (isGallery) {
  document.documentElement.dataset.theme = 'light'
  delete document.documentElement.dataset.accent
} else if (!isOutput) {
  applyAppearance(loadThemePref(), loadAccent())
  applyReduceMotion(loadReduceMotion())
  applyPanelStyle(loadPanelStyle())
  applyDensity()
}

// Operator only: the focus ring rules (see installFocusRing), on every operator window.
if (!isOutput && !prepareDeck && !isGallery) operatorWindows.each(installFocusRing)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <IconContext.Provider value={{ weight: ICON_WEIGHT }}>
      {isGallery && GalleryView ? (
        <Suspense fallback={null}>
          <GalleryView />
        </Suspense>
      ) : isOutput ? (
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
    </IconContext.Provider>
  </StrictMode>
)
