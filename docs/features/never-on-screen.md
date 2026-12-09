# Never on screen

### F-000 Never on screen
- Status: active
- Area: output / global
- Behavior:
  - The output never shows the desktop, a black flash between slides, a wrong slide, the next speaker's deck by accident, an error page, or the operator's own display.
  - No mouse cursor appears on any output window; no slider, video controls, or any other UI element appears on the output (only content); network outputs carry the same picture.
- Code: src/renderer/src/OutputView.tsx, src/renderer/src/model.ts, src/renderer/src/components/SlideLayers.tsx, src/main/display-output.ts
- Tests:
  - src/renderer/src/model.test.ts
  - e2e/smoke.mjs › "empty app shows STANDBY"
- Spec: PRODUCT.md
