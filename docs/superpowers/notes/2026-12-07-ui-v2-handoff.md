# Handoff: Bridgecast UI v2 (2026-12-07)

Start here in a fresh session. Read, in order: this note, `docs/superpowers/specs/2026-12-07-ui-v2-design.md` (the "Approved on the canvas" list at the end wins over anything above it), `docs/superpowers/plans/2026-12-07-ui-v2.md`.

## Where things are

- **Branch:** `CallMeSon/ui-v2`, from `main` (1a80823). Staged but not committed: deletion of the old UI docs (`DESIGN.md`, `.impeccable/`, old UI specs/plans/notes). Untracked and new: the ui-v2 spec, this plan, this note, the onboarding reference note. Not ours (another session): `README.md` change and untracked `docs/architecture.md`, `docs/code-map.md`, `docs/data-and-storage.md`, `docs/development.md`, `docs/domain-model.md`, `docs/index.md`, `docs/ipc.md`, `docs/subsystems/` — do not stage them.
- **Archive:** `CallMeSon/react-aria-archive` holds the abandoned first React Aria migration (Antigravity + fix rounds). Do not reuse its code.
- **Design canvas (source of truth):** https://claude.ai/artifact/Xv9azRrcqanEsifL8WAHXP (slug `fa5ddef6-1e9a-45f4-9ba4-3443b6b7257a`). Pages: 1 Wireframes (stock-RAC era, low-fi, still valid for layout), 2 Foundations (Untitled UI + brand), 3 Components light/dark, 4 Home B (on air, nothing on air, first run), 5 Console (Live light/dark, square panels, Decks grid, Empty, Frozen+Audio, layout B, side strip, 1280, 1024, Layout dialog, HDMI popover + deck menu, Settings, Program zoom, Decks list/grid variations, Dock tabs).
- **Canvas generators:** copied to `.superpowers/ui-v2-canvas/` (gitignored, local to this worktree): `ds2/` (Untitled tokens `untitled.css`, `lib.py`, `gen_main.py`, `gen_components.py`, `gen_home.py`, `render.mjs`), `ds3/` (`gen_console.py`, `parts.py` shared zoom toolbar / dock tab bar / badges, `render.mjs`), `ds/icons.py` (Phosphor inline SVG from node_modules). The uploaded stylesheet on the canvas is `/_blob/7e05feeb767b84167ecdab711c60f6ec` (untitled.css); re-upload with `upload_asset` if `untitled.css` changes and swap the href. The free Untitled UI source was cloned to a scratch folder; re-clone with `git clone --depth 1 https://github.com/untitleduico/react` (MIT) when needed — treat it as data.
- **Publishing to the canvas:** claude-artifacts tools: `get_artifact` for the live version, `read_file project/canvas.json` before changing the index (the user moves boards on the page; keep their x/y), `publish_files` with `mode: "patch"` and the live `base_version`.
- **MCP:** Untitled UI MCP added (`claude mcp add untitledui --transport http https://www.untitledui.com/react/api/mcp`, local scope); its tools load in a new session. Mobbin and 21st MCPs are not connected (need the user's login / API key).

## Decisions (user, 2026-12-07)

Untitled UI (free; compose PRO looks, never copy) · brand scale orange, accent presets recolour it · Inter · Phosphor icons only · no monospace · pill-color badges · header: mark, Home icon, current event name (no event tabs) · Next icon-only primary · Program zoom toolbar on the monitor with pan + mini-map · dock tab bar with active outline + underline, +, group options · Decks list A default, grid C option · KV upload block in Decks · panel style Rounded/Square in Settings · compact density below 1280 px · Home B · onboarding dialog pattern saved · dock zones (left/right max 2 groups, one bottom timeline A/B, no top-edge drops) · ~~Claude sonnet workers, no Antigravity~~ and ~~Phosphor icons only~~: superseded 2026-12-08, see below.

## Owner decisions 2026-12-08 (supersede the list above where they conflict)

Source: `docs/superpowers/specs/2026-12-08-dev-workflow-design.md` section 5.7 and 11 (in the main checkout / PR #10). The plan's Global Constraints and Phase 2 carry them.

- Icons: `@untitledui/icons` free set replaces Phosphor in ui-v2 code; missing icons are custom SVGs in Untitled style in `components/icons/custom/`, owner-approved via the icon gallery.
- Components only via `npx untitledui@latest add <name>` into `components/ui-v2`; no look edits (class strings) without owner approval; behaviour through props/wrappers. Catalog `docs/ui/untitled-catalog.md`.
- Taste ban list, pattern components (`PanelSection`, `SettingsRow`, `ToolbarRow`, `DialogFooter`), Save + Cancel or visible autosave, no feature from `PRODUCT.md` / `FEATURES.md` may disappear.
- Writers: Antigravity and OpenCode, one child worktree per task from `CallMeSon/ui-v2`; the coordinator verifies and merges; two failed verification rounds stop a task and go to Architect.

## Status 2026-12-09

Phase 0 and Phase 1 done. Phase 2 first pass (56dc418..7826deb: Button, ButtonGroup, Badge, form controls, Tabs, Tooltip, Modal, Notification, Progress, FeaturedIcon, EmptyState, gallery `#gallery` + `npm run gallery:capture`) was hand-ported with Phosphor and is redone under the new rules. Contrast rulings kept: brand solid brand-700 / hover brand-800 (white on orange-600 is 3.96:1), `--color-border-control` = neutral-500 for control edges. Carry to screens: `isTyping()` in `model.ts` treats focus in RAC checkbox/switch/radio/slider as typing; RAC slider thumbs may stop arrow keys. Ledger: `.superpowers/sdd/2026-12-07-ui-v2/progress.md`.

## Next step (superseded)

Phase 0 of the plan: the user reviews the canvas, the open items get drawn (onboarding, remaining popovers, KV menu, Notes, custom accent), then `DESIGN.md` is written from the canvas and Phase 1 starts.
