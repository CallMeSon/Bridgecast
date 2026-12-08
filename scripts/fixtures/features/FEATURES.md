# Features

Intro text that is not an entry.

## Show controls

### F-001 Bar
- Status: active
- Area: operator / Program column
- Behavior:
  - Prev and Next are always visible.
  - Disabled with no deck.
- Code: src/Bar.tsx, src/folder
- Tests:
  - src/bar.test.ts
  - e2e/fake.mjs › "bar shows Prev and Next"
- Manual: docs/test-checklist.md › "Bar on Windows"
- Spec: docs/spec.md
- Changed:
  - 2026-11-27 first version

### F-002 Clicker
- Status: windows-only
- Area: clicker
- Behavior: Keys are taken while in the background.
- Code: src/folder/inner.ts
- Tests: e2e/fake.mjs › "it's on air"
- Manual: docs/test-checklist.md › "Clicker saat Bridgecast di latar belakang (Windows)"

### F-003 Old thing
- Status: removed
- Area: legacy
- Behavior: Was removed.
- Code: src/gone.ts
- Removed: 2026-12-01, approved by owner (issue 99)
