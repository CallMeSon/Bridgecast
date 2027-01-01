<!-- acceptance: required -->

# Clicker

### F-040 Clicker keys in the background
- Status: active
- Area: clicker
- Acceptance:
  - AC-040.1 Given the default settings, then the clicker is on and the picked keys are PageDown,
    Right and Down (Next), PageUp, Left and Up (Prev); B, ., F5 and Esc are off. [none]
  - AC-040.2 Given the clicker is on, the operator window is open, a deck is on air and no
    Bridgecast window has focus, then the picked keys are claimed for Bridgecast: by the keyboard
    hook when it is ready, by Electron global shortcuts otherwise. [auto-blocked: #23]
  - AC-040.3 Given any Bridgecast window has focus, then the keys are not claimed and a press has
    no handler to run. On Windows the login window and a pop-up of a web page count as Bridgecast
    windows. [auto-blocked: #23]
    [auto: web-helper › "a pop-up with the focus counts as a window of Bridgecast"]
  - AC-040.4 Given the keys were claimed and a Bridgecast window takes focus, then every key is
    released. [auto-blocked: #23]
  - AC-040.5 Given nothing is on air (STANDBY, also with a KV but no deck), then the keys are not
    claimed and a press has no handler, so other apps keep them. [auto-blocked: #23]
  - AC-040.6 Given a claimed key is pressed while Bridgecast is in the background, then it runs
    the operator window's action: PageDown, Right and Down are Next; PageUp, Left and Up are Prev. [auto-blocked: #23]
  - AC-040.7 Given B, ., F5 or Esc is picked, then pressing it toggles Black like B in the operator
    window. [none]
  - AC-040.8 Given another app or the system keeps some picked keys, then the other keys stay
    claimed, and the status lists the kept keys by label in table order. [none]
  - AC-040.9 Given keys were kept by another app, then the Settings note reads "<keys> could not be
    claimed: another app is using it/them. The clicker still works while Bridgecast is focused." [manual: test-checklist › "Clicker saat Bridgecast di latar belakang (Windows)"]
  - AC-040.10 (Linux) Given a Wayland session and kept keys, then the note reads "<keys> could not
    be claimed. This Linux session (Wayland) may not allow keys outside Bridgecast. The clicker
    still works while Bridgecast is focused." [none]
  - AC-040.11 Given the picked key list changes while keys are claimed, then keys no longer picked
    are released and new ones claimed, with no restart. [none]
  - AC-040.12 Given the picked key list is empty, then nothing is claimed and the status is not
    active. [none]
  - AC-040.13 Given a register call throws (for example on Wayland), then the error is caught, the
    key counts as failed, and the app keeps running. [none]
  - AC-040.14 Given Bridgecast quits, then every key it claimed is released. [none]
  - AC-040.15 Given Settings > Shortcuts and clicker, then the switch "Clicker works when Bridgecast is in the
    background" is on by default, each key button shows its label with aria-pressed, and every key
    button is disabled while the switch is off. [none]
  - AC-040.16 Given B or . is picked, then Settings says "B and . cannot be typed in other apps
    while Bridgecast is in the background."; with no key picked it says "No keys are selected, so
    nothing is taken." [none]
  - AC-040.17 Given keys are saved, then unknown ids are dropped, a duplicate is kept once in table
    order, an empty list stays empty, and a non-list value restores the defaults. [none]
  - AC-040.18 Given a switch value that is not true or false, or a key value that is not a list, is
    saved, then main refuses it with "The clicker setting is not valid. Reload the app, then try
    again." or "The clicker keys are not valid. Reload the app, then try again." [none]
  - AC-040.19 Given the keys are claimed by global shortcuts, when the Program goes Off air or a
    Bridgecast window takes focus and a claimed key is pressed before the next sync, then the press
    re-checks the same gate as the keyboard hook and does not step the Program. [none]
- Code: src/main/clicker.ts, src/shared/clicker.ts, src/renderer/src/components/ClickerSection.tsx
- Tests:
  - e2e/tauri-live.mjs › "a late clicker reply does not put the console behind the saved clicker switch"
  - src/main/clicker.test.ts
  - src/shared/clicker.test.ts
  - e2e/clicker.mjs › "off air in the background: keys are not claimed"
  - e2e/clicker.mjs › "the app ends at once with shortcut keys claimed"
- Manual: docs/test-checklist.md › "Clicker saat Bridgecast di latar belakang (Windows)"
- Spec: docs/superpowers/specs/2026-11-29-exclusive-clicker-keys-design.md
- Changed:
  - 2027-01-01 (#258) a pop-up of a web page counts as a Bridgecast window on Windows
  - 2026-12-09 global-shortcut presses re-check the on-air/focus gate (#44)

### F-041 Exclusive clicker keys (Windows keyboard hook)
- Status: windows-only
- Area: clicker
- Acceptance:
  - AC-041.1 (Windows) Given the key helper is ready, then the picked keys are taken by the hook,
    no global shortcut is registered, and the status mode is "exclusive". [auto-blocked: #23]
  - AC-041.2 (Windows) Given the hook is ready, when a picked key is pressed in another app, then
    its action runs and that app does not get the key; an unpicked key is delivered. [auto-blocked: #23]
  - AC-041.3 (Windows) Given the hook is ready, when a Bridgecast window has focus or nothing is on
    air, then the taken list is empty and a late key event does nothing. [auto-blocked: #23]
  - AC-041.4 (Windows) Given a key is held down, then the Program steps once: repeats follow the
    first press and send no more events. [manual: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)"]
  - AC-041.5 (Windows) Given injected keys from vendor clicker software, then they are taken like
    physical keys and the other app does not get them. [manual: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)"]
  - AC-041.6 (Windows) Given a key injected by Bridgecast itself with dwExtraInfo 0x42434B31
    ("BCK1"), then the hook passes it, so there is no loop. [none]
  - AC-041.7 (Windows) Given Shift, Ctrl, Alt or Win is held, then a listed key is delivered to the
    app (Alt+Left, Win+arrow and Ctrl+PageDown keep working). [manual: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)"]
  - AC-041.8 (Windows) Given a key-down was swallowed, then its key-up is swallowed too, so no app
    sees half a key. [manual: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)"]
  - AC-041.9 (Windows) Given the helper is missing or fails to start, then the app falls back to
    global shortcuts (mode "shortcut") at once and the clicker keeps working while the helper
    retries. [auto-blocked: #23]
  - AC-041.10 (Windows) Given the helper kept failing and the three restarts are used up, then
    Settings shows "The key helper could not start. Some apps may still get these keys." [none]
  - AC-041.11 (Windows) Given an app running as administrator has focus, then the keys still reach
    it (the hook is not elevated); in exclusive mode Settings says "An app running as administrator
    still gets these keys." [manual: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)"]
  - AC-041.12 (Windows) Given the helper exits or stops answering a ping, then it is restarted
    1000 ms later; after three restarts a further loss gives up, sets failed and reports the problem
    once, and the shortcut path stays until the clicker is turned off and on again (or the app
    restarts). [none]
  - AC-041.13 (Windows) Given the helper is restarted, then the remembered key list is sent to the
    new helper. [none]
  - AC-041.14 (Windows) Given the feature is on and the operator window is open, then the helper
    runs even off air; it stops when the clicker is turned off, the operator window closes, or the
    app quits. [none]
  - AC-041.15 (Windows) Given a packaged build, then the helper is resources/key-bridge/key-bridge.exe;
    in development it is native/key-bridge/bin/Release/net48/key-bridge.exe. [none]
  - AC-041.16 (Windows) Given the hook is running, then it is reinstalled every 5000 ms so Windows
    cannot silently drop it. [none]
  - AC-041.17 (Windows) Given a real clicker and another app in front, then Next and Prev step the
    Program and the other app's cursor stays still. [manual: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)"]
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
- Acceptance:
  - AC-042.14 Given Preview is on (F-049), a background clicker key drives the show, never the
    preview. [auto: preview › "a background clicker press advances the show, not the preview"]
  - AC-042.1 Given the clicker is on by default, then the chip starts with aria-pressed true. [auto: smoke › "clicker chip starts on"]
  - AC-042.2 Given the chip, when it is clicked once, then the clicker turns off: aria-pressed
    false and data-state "off". [auto: smoke › "one click on the clicker chip turns the clicker off"]
  - AC-042.3 Given the clicker was turned off by the chip, when it is clicked again and "Turn on" is
    confirmed, then the clicker turns on: aria-pressed true and data-state not "off". [auto: smoke › "a second click on the clicker chip turns the clicker back on"]
  - AC-042.4 Given a deck is on air and the keys are claimed in the background, then the chip reads
    "Keys taken" with data-state "taken". [auto-blocked: #23]
  - AC-042.5 Given nothing is on air, then the chip reads "Keys free" with data-state "free". [auto-blocked: #23]
  - AC-042.6 Given the clicker is off, then the label is "Clicker off" and the icon is Ban; on air
    with the keys not claimed the label is "Clicker", and the state is told by the word, not only
    by the colour. [none]
  - AC-042.7 Given each state, then the tooltip reads exactly "<label> — <title>": "Clicker off —
    Clicker works only while Bridgecast is focused. Click to turn on.", "Keys free — Nothing is on
    air, so clicker keys go to other apps. Click to turn the clicker off.", "Clicker — Clicker keys
    work in other apps. Click to turn off." and "Keys taken — Clicker keys work in other apps.
    Click to turn off.". [none]
  - AC-042.8 Given a click on the chip, then the chip does not take focus, so the next Space steps
    the Program instead of pressing the chip again. [auto-blocked: #23]
  - AC-042.9 Given setClicker or setClickerKeys rejects, then the error is in the chip label
    (aria-label "<label>: <error>") and in the tooltip, not only in the tooltip. [none]
  - AC-042.10 Given the status has not arrived yet, then the chip renders nothing. [none]
  - AC-042.11 (Windows) Given a physical clicker while another app is focused, then the chip shows
    "Keys taken" while the operator window is visible but not focused; one click turns the clicker
    off and the other app gets its arrow keys again. [manual: test-checklist › "Tombol clicker eksklusif (Windows, 2026-11-29)"]
  - AC-042.12 Given any clicker state, then the chip always shows its dot: gray off, green on. [none]
  - AC-042.13 Given the clicker is off, when the chip is clicked, then a confirmation asks first; on
    "Turn on" a toast says "Clicker is on". [none]
- Code: src/renderer/src/components/ClickerChip.tsx, src/renderer/src/components/clicker-view.ts, src/renderer/src/components/useClickerStatus.ts
- Tests:
  - src/renderer/src/components/clicker-view.test.ts
  - e2e/smoke.mjs › "one click on the clicker chip turns the clicker off"
  - e2e/smoke.mjs › "a second click on the clicker chip turns the clicker back on"
- Manual: docs/test-checklist.md › "Clicker saat Bridgecast di latar belakang (Windows)"
- Spec: docs/superpowers/specs/2026-11-29-exclusive-clicker-keys-design.md
- Changed:
  - 2026-12-11, approved by owner (PR #71): turning the clicker on asks for confirmation first and a toast confirms it; the dot always shows.
