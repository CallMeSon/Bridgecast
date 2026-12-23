# Bridgecast Website — Step 1 Design Directions Report (Round 2)

Branch: `site/new-website` (from `main`)
Files: `site/web-directions/` (`a/`, `b/`, `c/`, `shared/`, `assets/`)
Pictures: `C:/Users/PC/.cache/bridgecast-review/site/directions/` (24 page renders + `first-screens.png` + `overview.png`)
Domain used for canonical and Open Graph tags: `https://bridgecast.gersons.my.id/` and `https://bridgecast.gersons.my.id/download`
Templates used: none (authored from scratch in plain HTML, CSS, and vanilla JS strictly on `DESIGN.md`: Inter 400/500/600/700, Tailwind neutral grey, Untitled orange reserved once per screen for LIVE, Untitled 24 px stroke-2 icons, original Bridgecast and DigiOH SVGs).

---

## The Three Directions

### Direction A — The big screen (`a/index.html`, `a/download.html`)
- **Idea:** The first view is the audience's view: one unframed live slide fills the viewport edge to edge, with the Bridgecast name, a single orange LIVE mark, and a stark white/black download bar sitting on the dark auditorium floor beneath it. As you scroll, the picture pulls back into the Program monitor inside the real console, and the full-width big screen returns between chapters alongside extreme Inter scale shifts (`Never black. Never desktop.`, `1920×1080 2560×1440 3840×2160`, `HDMI. NDI. OMT.`).
- **Weak side:** The opening lives or dies by the visual quality of the real full-bleed audience slide — until the demo-event capture lands, the top 74 vh is an understated grey stage, and on small phones the pull-back perspective change is more subtle than on desktop.

### Direction B — The run sheet (`b/index.html`, `b/download.html`)
- **Idea:** Light by default, the page is structured as a stage manager's printed running order with zero cards: hairline column rules (`TIME`, `OPERATOR ACTION`, `WHAT THE ROOM SEES`), giant tabular Inter timestamps (`08:45` to `11:30`) where a single orange `LIVE` mark walks down the sheet as you scroll, and three huge full-width pictures breaking dramatically across the columns. The download page follows the exact same ruled dispatch-sheet form with giant tabular version numbers (`0.6.1`, `0.5.1`) and honest platform limits beside each installer.
- **Weak side:** The printed timetable aesthetic feels immediately authentic to AV technicians and event producers, but a first-time committee member who has never read a cue sheet may take an extra second to realise the timestamps are an illustrative show flow rather than a literal schedule.

### Direction C — Four keys (`c/index.html`, `c/download.html`)
- **Idea:** Bridgecast is controlled by four keys, so the page is four full-viewport screens owned by gigantic Inter glyphs — `Space`, `F`, `K`, and `B` — and every key genuinely works right on the page by keyboard, click, or touch (`Space` steps live slides, `F` freezes the audience progress rail while the console cursor keeps moving, `K` switches to the Key visual, and `B` turns the whole page black with a safe `B` / `Escape` / tap exit). The download page echoes the same monumental Inter key aesthetic with a giant OS display (`Windows` / `Linux` / `macOS`) above crisp installer and release-note bands.
- **Weak side:** Full-page `B` blackout and live `Space` keyboard handling require careful boundaries so they never hijack normal scrolling or form/button focus (handled cleanly in `shared/site.js`, including an `aria-live` announcer and `Escape` exit, though keyboard-only visitors who press `Space` while scrolled mid-page to scroll down expect page scroll unless clicking the trigger — worth testing with real operators before shipping).

### Recommendation
**Direction A ("The big screen")** for the public landing and download site, or **Direction C ("Four keys")** if the owner wants the single most shareable interactive hook ("press B and the whole site goes black"). Direction A has the strongest universal clarity for both `PRODUCT.md` personas (an AV technician sees the Program-to-desk reveal and LED canvas resolutions immediately; a first-time committee member understands "what the audience sees vs what you control" in three seconds without reading a word), while Direction B ("The run sheet") is the sharpest pure-typography contrast piece.

---

## Impeccable Critique and Audit Summary

Method: `⚠️ DEGRADED: single-context (delegated worker run)` — static `impeccable detect --json` on all 6 HTML files + rendered Puppeteer `impeccable detect --json --viewport 1440x900` and `--viewport 390x844` across all directions + visual inspection of all 26 rendered PNGs (`1440` and `390`, dark and light).

### Design Specificity Verdict
After Round 2 rebuild, all three directions pass the 200 px thumbnail and "could this be another product?" tests:
- **A** could only belong to a live screen/projection controller (audience full-bleed stage stepping back to console).
- **B** could only belong to a live event show-calling tool (time-cued run sheet with `OPERATOR ACTION` vs `WHAT THE ROOM SEES` and walking `LIVE` tally).
- **C** could only belong to Bridgecast (real working `Space` / `F` / `K` / `B` show keys with live freeze and safe full-page blackout).

### Fixed During Audit & Critique
1. **Round 1 -> Round 2 structural overhaul:** Replaced three too-similar layouts with three unmistakable 200 px-recognizable concepts; removed orange primary buttons so orange appears at most once per screen (`LIVE` state only) and primary CTAs use stark white-on-dark / black-on-light; purged generic phrases ("Quietly engineered", "Built for the details...", "signal chain"); shortened total page length (`B`: 4551 px, `C`: 6245 px, `A`: 7949 px).
2. **Contrast (`low-contrast`):** Fixed `.stage-screen .real-media` in `a/style.css` (was hardcoded `#141414` behind `#404040` light text, 1.8:1 -> `var(--bc-slot)`, >= 7:1 in both themes); fixed primary keycap alpha contrast in Round 1 (`4.4:1` -> `7.7:1`).
3. **Layout collision & mobile overflow (`390 px`):** Fixed `c/download.html` giant `Windows` display colliding with right-column text at 1440 px by stacking giant OS heading above the hairline meta/CTA bar; replaced the CSS infinite marquee `.ticker-track` in `c/index.html` (flagged by `impeccable detect` as `marquee` and causing 390 px horizontal overflow) with a 6-segment stepped live/frozen progress rail (`0` overflow across all 24 views).
4. **Type hierarchy & measure (`flat-type-hierarchy`, `line-length`):** Raised `h2` in `a/download.html` and `c/download.html` from 20 px to 24 px (`15 -> 18 -> 24 -> 44+`) and tightened `.rel-body` in `c/style.css` to `54ch` so rendered line lengths stay under 80 characters.
5. **Hidden attribute override:** Added `[hidden] { display: none !important; }` in `shared/tokens.css` so secondary installer buttons stay hidden on Windows.
6. **Duplicate orange badges:** Removed extra orange `LIVE` pills from static platform rows on download pages so orange appears once per screen.

### Remaining Items
1. **Deterministic scan (`overused-font`):** `impeccable detect` reports `Primary font: inter` (1 warning per page). Verified false positive: `DESIGN.md` explicitly pins Inter as the sole typeface and overrides skill font recommendations. All non-Inter static and rendered findings across all 6 pages and both viewports (`1440x900` and `390x844`) are **0**.
2. **Real app pictures and clips pending:** The second worker's designed demo-event captures in `C:/Users/PC/.cache/bridgecast-review/site/app/` have not landed yet, so every media area currently renders as a clean proportion-locked neutral-grey slot naming the exact capture expected.

### Audit Health Score (All 3 Directions)
| Dimension | Score | Notes |
| --- | --- | --- |
| Accessibility | 4/4 | >= 4.5:1 contrast everywhere, visible `#ef6820` focus rings, skip links, semantic landmarks, `aria-live` + `Escape` safe exit on C's blackout, `prefers-reduced-motion` honoured |
| Performance | 4/4 | Pure static HTML/CSS/vanilla JS, self-hosted variable Inter WOFF2, zero frameworks or decorative blur/motion |
| Theming | 4/4 | Full light & dark `DESIGN.md` tokens, theme-swapped Bridgecast & DigiOH original SVGs, B light-default / A & C dark-default |
| Responsive Design | 4/4 | 0 horizontal overflow across all 24 views at 1440 px and 390 px, >= 44 px touch targets |
| Implementation Integrity | 3/4 | 0 non-Inter `impeccable detect` findings; drops 1 point solely because real app media slots await the incoming demo-event captures |
| **Total** | **19/20** | **Excellent** (pending real app media drop-in) |

---

## Missing Real App Pictures & Clips Needed (`C:/Users/PC/.cache/bridgecast-review/site/app/`)

Every direction uses `data-media-slot` containers at exact `16:9` aspect ratio ready for dark and light captures from the demo event:

1. **Audience output — single live slide** (`opening-audience-slide`): Full-bleed 16:9 picture of what the projector/LED wall shows on Slide 1 (no console chrome).
2. **Full operator console — live on air** (`console-full`, `sheet-console-overview`, `fk-space-console`): Dark and light 16:9 captures showing Decks, Program monitor with the exact same Slide 1, Info, and Slide strip.
3. **Short clip 1 — Space key taking next slide live** (`clip-take-live`, `sheet-take-clip`): 16:9 clip (or paired console + audience frame) showing one `Space` press advancing a PowerPoint animation step / slide from console to audience screen.
4. **Preview while live & Frozen** (`feature-preview-clicker`, `fk-freeze-preview`): Dark and light 16:9 console with Decks switched to Preview (or `FROZEN` active) inspecting another speaker's slide while the live show stays untouched.
5. **Key visual on air** (`fk-kv-stage`): Dark and light 16:9 console and audience frame showing the event Key visual covering the screen (`KV` tally).
6. **Canvas sizes picker** (`feature-canvas`, `fk-canvas`): Dark and light 16:9 capture with the Canvas popover open showing Full HD, 2K QHD, 4K UHD, Match HDMI display, and Custom dimensions.
7. **Audio Mixer & Sound routing** (`feature-sound`, `fk-sound`): Dark and light 16:9 capture showing Audio Mixer faders, peak meter, and Sound popover (`Local device / Network / Both`, Monitor headphones).
8. **HDMI / NDI / OMT outputs & Clicker** (`sheet-outputs-mixer`, `fk-outputs-clicker`): Dark and light 16:9 captures of the HDMI, OMT, and NDI popovers and Clicker status/settings.

---

## Fact Traceability

Every claim across all 6 pages maps directly to `PRODUCT.md`, `FEATURES.md`, `CHANGELOG.md`, `docs/brand/voice.md`, and GitHub Releases (latest `v0.6.1`, December 18, 2026; Linux `v0.5.1`, December 11, 2026). No unreleased features, no Rust/Tauri references, no pricing/free/trial/support promises, no invented customers/quotes/metrics, no vMix comparisons, and exact required footer trademark line (`NDI is a registered trademark of Vizrt NDI AB. PowerPoint is a trademark of Microsoft.`) plus untouched DigiOH light/dark SVGs (`Powered by` + `alt="DigiOH"`, no link).
