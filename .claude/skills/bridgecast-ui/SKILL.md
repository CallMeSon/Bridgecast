---
name: bridgecast-ui
description: Use for any UI change in src/renderer/. Enforces component source order, Untitled UI and icon rules, DESIGN.md tokens and prohibitions, taste references, and verification.
---

# Bridgecast UI

Before editing any screen, read its [`FEATURES.md`](FEATURES.md) entries and check [`docs/ui/reference/`](docs/ui/reference/README.md) (`screenshots/` for current `main`, `ds2/` for the `ui-v2` target).

## 1. Component source order

1. **Reuse existing `src/renderer/src/components/ui/`** (Base UI on `main` today: `alert`, `badge`, `button`, `context-menu`, `dialog`, `dropdown-menu`, `input`, `kbd`, `label`, `motion`, `popover`, `portal`, `progress`, `select`, `slider`, `switch`, `tabs`, `toast`, `toggle`, `toggle-group`, `tooltip`). Do not add new Base UI components without owner approval.
2. **Target library (Untitled UI / `react-aria-components`)**: check [`docs/ui/untitled-catalog.md`](docs/ui/untitled-catalog.md) before creating anything. Once `ui-v2` lands, add missing primitives only via `npx untitledui@latest add <name>` into `components/ui-v2/`. Never import `react-aria-components` outside `components/ui-v2/` (guarded by `ui-imports.test.ts`).
3. **Custom primitives**: only with explicit owner approval, placed in `ui/`, never as classes in `app.css`. No new UI libraries without owner approval.

**Untitled UI rule:** change state/behavior via props or a wrapper outside the component. Editing Untitled visual class strings is a design change: get owner approval and record it under `## Design changes` in `.github/pull_request_template.md`.

## 2. Icons

- New UI uses `@untitledui/icons` (free line set, 24px grid, stroke 2). Filled live states use shape or a filled badge. No other icon packs (Phosphor, Lucide, etc.) in new UI.
- If an icon is missing from the free set (check synonyms first), add a custom SVG in `src/renderer/src/components/icons/custom/` matching Untitled style (`viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`, `strokeWidth={2}`, `strokeLinecap="round"`, `strokeLinejoin="round"`, ~2px visual padding; props `size`, `color`, `className`, `aria-hidden`), note it in the PR, and attach light/dark 16/20/24px comparison screenshots for owner approval.

## 3. Tokens, taste, and mandatory patterns

- Use `DESIGN.md` tokens only (`tokens.css`); greys are the Untitled neutrals (never slightly blue); do not retune the palette without owner approval. Follow `DESIGN.md` `## Do not` (no arbitrary `-[Npx]`/`-[Nrem]` values, no `bg-gradient`/`linear-gradient`, no `shadow-[...]` outside tokens, no cards inside panels, no extra helper paragraphs, no icons on every label; guarded by `ui-taste.test.ts`).
- **Saving:** settings and per-item options autosave with visible `"Saved"` feedback; creation dialogs have a primary action + Cancel.
- **States:** every screen/control handles loading, empty, error (problem + recovery), and disabled-when-on-air where relevant.
- **Accessibility:** full keyboard operation, visible focus, state never by color alone.
- **Show controls:** never hide, move, or merge transport bar, tally, Freeze, Black, or KV without an approved `Changed` entry in `FEATURES.md`.

## 4. Verification before PR

1. New screens or major layout changes require an owner-approved mockup before coding.
2. Name the nearest reference screen in the PR (`## Design changes` / `## Verification`) and fill `## UI component source` in `.github/pull_request_template.md`.
3. Run `impeccable` critique against the reference screen.
4. Run `npx vitest run src/renderer/src/ui-imports.test.ts src/renderer/src/ui-taste.test.ts src/renderer/src/neutral-colours.test.ts` and the test files you touched. The screen's e2e checks and the full `npm test` run on GitHub Actions (`bridgecast-qa`, "Where tests run").
5. Capture and attach light and dark screenshots of every changed screen.
