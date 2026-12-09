# Clicker

### F-040 Clicker keys in the background
- Status: active
- Area: clicker
- Behavior:
  - With Settings > Clicker on (default) and something on air, the picked clicker keys (default PageDown, Right, Down = Next; PageUp, Left, Up = Prev; B, ".", F5, Esc = Black, off by default) drive the Program while another app has focus. Off air (STANDBY) the keys belong to other apps.
  - Elsewhere than Windows, and as fallback, the keys come from global shortcuts that some apps can still bypass.
  - The global-shortcut path re-checks the same condition as the keyboard hook on every press, so a key pressed after going Off air (or after a window takes focus), before the next sync, does not step the Program.
- Code: src/main/clicker.ts, src/shared/clicker.ts, src/renderer/src/components/ClickerSection.tsx
- Tests:
  - src/main/clicker.test.ts
  - src/shared/clicker.test.ts
  - e2e/clicker.mjs › "off air in the background: keys are not claimed"
- Manual: docs/test-checklist.md › "Clicker saat Bridgecast di latar belakang (Windows)"
- Spec: docs/superpowers/specs/2026-11-29-exclusive-clicker-keys-design.md
- Changed:
  - 2026-12-09 global-shortcut presses re-check the on-air/focus gate (#44)

### F-041 Exclusive clicker keys (Windows keyboard hook)
- Status: windows-only
- Area: clicker
- Behavior:
  - On Windows the picked keys are taken from every other app by a keyboard hook (`native/key-bridge`, a C# helper); injected keys from vendor clicker software are included. They are not taken while an app running as administrator is focused. If the helper is missing or fails the app falls back to global shortcuts.
  - Tests only cover the fake hook (`PPT_KEY_HOOK_FAKE`, only with `PPT_OUTPUT_DUMP`).
- Code: src/main/key-hook.ts, src/main/clicker.ts, native/key-bridge
- Tests:
  - src/main/key-hook.test.ts
  - src/main/clicker.test.ts
- Manual: docs/test-checklist.md › "Tombol clicker eksklusif (Windows, 2026-11-29)"
- Spec: docs/superpowers/specs/2026-11-29-exclusive-clicker-keys-design.md
- Changed:
  - 2026-11-29 exclusive keys through a hook added

### F-042 Clicker chip
- Status: active
- Area: operator / header
- Behavior:
  - The header chip says Clicker, Keys taken, Keys free or Clicker off, and one click turns the feature off or on. A failed switch shows its error in the label, not only in the tooltip. A mouse click leaves no focus behind, so the next Space is still Next.
- Code: src/renderer/src/components/ClickerChip.tsx, src/renderer/src/components/clicker-view.ts, src/renderer/src/components/useClickerStatus.ts
- Tests:
  - src/renderer/src/components/clicker-view.test.ts
  - e2e/smoke.mjs › "one click on the clicker chip turns the clicker off"
  - e2e/smoke.mjs › "a second click on the clicker chip turns the clicker back on"
- Manual: docs/test-checklist.md › "Clicker saat Bridgecast di latar belakang (Windows)"
- Spec: docs/superpowers/specs/2026-11-29-exclusive-clicker-keys-design.md
