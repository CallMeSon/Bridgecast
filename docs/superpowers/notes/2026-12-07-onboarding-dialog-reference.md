# First-run onboarding dialog: reference (user, 2026-12-07)

The user saved this pattern for Bridgecast's first-run onboarding. Source: a 21st.dev / Origin UI demo built on Radix Dialog + shadcn (Tailwind). It is a pattern reference only: Bridgecast builds it with the UI v2 system (Untitled UI on React Aria `Modal`/`Dialog`, Phosphor icons, Inter), not with Radix or lucide.

## The pattern

- Modal dialog, about 400 px wide, opens on first launch (and can be reopened from Help / Settings).
- Top: a 16:9 illustration or screenshot inset 8 px inside the dialog with rounded corners; the close button (×) sits over it at the top right.
- Body (24 px padding): title (lg semibold) and one to two lines of description (sm, secondary).
- Footer row: step dots on the left (current dot solid brand, others 20% opacity), buttons on the right: `Skip` (tertiary, closes) and `Next` with a trailing arrow (primary); the last step shows `Okay` / `Get started` (primary, closes).
- Steps reset to 1 every time the dialog opens.
- Motion: fade + slight zoom in/out (off under reduce motion).

## Bridgecast content (draft, to confirm with the user)

1. Welcome to Bridgecast: run the show from one window; the audience sees only the Program output.
2. Add your decks: drop PowerPoint, PDF, video folders or add a web page.
3. Connect the outputs: HDMI to the projector or LED, OMT and NDI over the network.
4. Take it to air: Space or → takes the next slide; F freezes, B goes to black, K shows the key visual.

## Reference code (as supplied by the user)

Kept verbatim for reference in the user's message of 2026-12-07 (Radix `@radix-ui/react-dialog` component + demo with `stepContent`, dots and Skip/Next/Okay). Do not copy it into the app; rebuild with the ui v2 components.
