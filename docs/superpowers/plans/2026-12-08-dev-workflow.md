# Dev workflow (inventory, CI gate, skills) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Perubahan yang merusak atau menghapus fitur Bridgecast tertangkap sebelum masuk `main`.

**Architecture:** `FEATURES.md` adalah daftar fitur yang dicek mesin oleh `scripts/check-features.mjs`.
Satu job CI (`ci.yml`) menjalankan cek itu bersama typecheck, Vitest, lint dan e2e (xvfb) di setiap PR
dan setiap push ke `main`. Dua skill repo (`bridgecast-workflow`, `bridgecast-ui`) dan `AGENTS.md`
memberi tahu agent cara bekerja di atas gerbang itu.

**Tech Stack:** Node 22, GitHub Actions `ubuntu-latest`, Vitest (node env), Playwright e2e scripts di
`e2e/*.mjs`, `xvfb-run`. Tidak ada dependency baru.

**Spec:** `docs/superpowers/specs/2026-12-08-dev-workflow-design.md` (disetujui owner 2026-12-08).
Executor membaca spec dan plan ini.

## Global Constraints

- Semua cabang dibuat dari `origin/main` terbaru (`v0.4.1`, `64a7223` atau lebih baru). Bukan dari
  `ui-v2` atau `feat/audio-mixer-layout`.
- Satu fase = satu PR ke `main`. Fase 2 mulai setelah PR fase 1 merge; fase 3 setelah fase 2.
- Tidak ada dependency npm baru. Script cek ditulis dalam Node `.mjs` tanpa library.
- Prettier repo: tanpa titik koma, kutip tunggal, lebar 100.
- Commit: `git -c user.name="Gerson Sebastian" -c user.email="sebastiangerson24@gmail.com" commit ...`.
  Stage hanya file sendiri. Jangan commit `.superpowers/`, native build output, binary OMT.
- Dark palette "Tuning B" tidak diubah.
- E2E tanpa retry otomatis; job CI `timeout-minutes: 30`.
- Jangan pernah melewati gerbang: tidak ada `--no-verify`, `eslint-disable` baru, atau skip test diam-diam.
- Library UI target skill: Untitled UI di atas `react-aria-components`. Di `main` tetap reuse komponen
  `src/renderer/src/components/ui` (Base UI); tidak menambah komponen Base UI baru tanpa persetujuan owner.
- Owner adalah satu-satunya yang menyetujui perubahan atau penghapusan fitur.

## Review Focus

1. File dengan akhir baris CRLF (owner juga bekerja di Windows): parser `FEATURES.md` harus membaca
   `\r\n` sama dengan `\n`. Test di Task 2.1.
2. Pesan `check(...)` yang berisi kutip, backtick atau `›`: rujukan inventory tetap cocok sebagai
   substring literal. Test di Task 2.1.
3. File fitur di-rename di PR yang sama dengan entri yang sudah diupdate: cek lolos. Path lama di
   entri: cek gagal dan menyebut ID fitur. Test di Task 2.1.
4. Heading `Manual` dicocokkan persis dengan baris `## ...` di `docs/test-checklist.md`, termasuk
   tanda kurung dan tanggal ("Clicker saat Bridgecast di latar belakang (Windows)"). Test di Task 2.1.
5. Suite e2e yang merah di `main` sebelum fase 1: dilaporkan dan ditandai `BLOCKED`, tidak di-skip
   diam-diam. Dicek di Task 1.2.

---

## Fase 1: Gerbang dasar (PR 1)

### Task 1.1: Lint bersih

**Files:**
- Modify: file yang berisi 8 error lint yang diketahui (`scripts/*`, `src/shared/program.test.ts`, dst.;
  temukan dengan `npm run lint`)

- [ ] **Step 1:** `npm ci && npm run lint`. Catat setiap error (file:line, rule) di deskripsi PR.
- [ ] **Step 2:** Perbaiki setiap error tanpa mengubah perilaku. Bila satu error tidak bisa diperbaiki
  tanpa mengubah perilaku, tambahkan file itu ke `ignores` di `eslint.config.mjs` dengan komentar
  satu baris berisi alasannya, dan sebut di PR.
- [ ] **Step 3:** `npm run lint` → exit 0. `npm run typecheck` dan `npm test` → lolos.
- [ ] **Step 4:** Commit `chore(lint): clear the known lint errors`.

### Task 1.2: CI workflow

**Files:**
- Create: `.github/workflows/ci.yml`
- Modify: `.github/workflows/site.yml` (hapus trigger `release: types: [published]`)
- Modify: `CLAUDE.md` (hapus kalimat "Lint has 8 known errors ...; do not add new ones" dan ganti
  dengan "Lint must pass; CI runs it")

**Interfaces:**
- Produces: workflow `CI`, job id `check`, nama status `check` (dipakai owner untuk branch protection).

- [ ] **Step 1:** Tulis `ci.yml`: trigger `pull_request` ke `main` dengan types
  `[opened, synchronize, reopened, ready_for_review]` dan `if` yang melewati draft; `push` ke `main`;
  `workflow_dispatch`. `concurrency` per ref dengan `cancel-in-progress: true`. Job `check`,
  `runs-on: ubuntu-latest`, `timeout-minutes: 30`, Node 22 dengan cache npm, `npm ci`, lalu langkah
  bernama: `Typecheck` (`npm run typecheck`), `Unit tests` (`npm test`), `Lint` (`npm run lint`),
  `E2E` (`xvfb-run -a -s '-screen 0 2560x1440x24' npm run test:e2e:all`). Install paket sistem yang
  dibutuhkan Electron di Ubuntu (xvfb dan library GTK/NSS) di satu langkah sebelum `npm ci`.
- [ ] **Step 2:** Push cabang, buka PR (non-draft) agar CI jalan. Baca hasilnya dengan
  `gh pr checks`.
- [ ] **Step 3:** Untuk setiap suite e2e yang merah: jalankan suite itu saja secara lokal dengan
  `xvfb-run`. Bila penyebabnya lingkungan CI (paket hilang, ukuran layar), perbaiki di `ci.yml`.
  Bila penyebabnya bug atau flaky dan perbaikannya kecil (< ~30 baris), perbaiki. Bila tidak,
  keluarkan suite itu dari `test:e2e:all` di `package.json` dan tambahkan barisnya ke
  `docs/superpowers/plans/README.md` (Task 1.3) sebagai `BLOCKED` dengan penyebab satu baris.
- [ ] **Step 4:** CI hijau di PR. Catat durasi job `check` di deskripsi PR.
- [ ] **Step 5:** Commit `ci: typecheck, unit, lint and e2e on every pull request` dan
  `ci(site): stop deploying from release tags`.

### Task 1.3: Template PR dan status plan

**Files:**
- Create: `.github/pull_request_template.md`
- Create: `docs/superpowers/plans/README.md`

- [ ] **Step 1:** Template PR dengan bagian berurutan, masing-masing dengan komentar petunjuk satu baris:
  `## Problem`, `## Change` (satu bullet per perilaku), `## Features touched` (ID `F-nnn` atau "None"),
  `## Design changes` ("None" bila tidak ada), `## UI component source` (checklist: reused existing
  `components/ui` component / Untitled UI or react-aria primitive / custom primitive with owner
  approval link / no UI primitive added), `## Verification` (diakhiri baris `Not checked: ...`),
  `## Merge danger` (Door: two-way atau one-way; Blast radius).
- [ ] **Step 2:** `plans/README.md`: satu paragraf tujuan, lalu tabel
  `| Plan | Title | Status | PR / note |` berisi setiap file di `docs/superpowers/plans/` (status
  dibaca dari git log dan notes; bila ragu tulis `UNKNOWN`, jangan menebak), ditambah baris untuk
  plan ini. Nilai status: `TODO | IN PROGRESS | DONE | MERGED | BLOCKED (alasan) | REJECTED (alasan) | UNKNOWN`.
  Tambahkan suite e2e `BLOCKED` dari Task 1.2.
- [ ] **Step 3:** Salin spec dan plan ini dari `C:/ppt-share/docs/superpowers/specs/2026-12-08-dev-workflow-design.md`
  dan `C:/ppt-share/docs/superpowers/plans/2026-12-08-dev-workflow.md` (belum di-commit di checkout itu)
  ke cabang ini.
- [ ] **Step 4:** Commit `docs: pull request template, plan status table, dev workflow spec and plan`.

### Task 1.4: Ticketing GitHub Issues (disetujui owner 2026-12-08)

**Files:**
- Create: `.github/ISSUE_TEMPLATE/bug.md`, `.github/ISSUE_TEMPLATE/feature.md`, `.github/ISSUE_TEMPLATE/config.yml`
  (`blank_issues_enabled: false`)
- Create: `docs/agents/issue-tracker.md`, `docs/agents/triage-labels.md`, `docs/agents/domain.md`
- Modify: `CLAUDE.md` (blok `## Agent skills`), `.github/pull_request_template.md` (baris pertama)

- [ ] **Step 1:** Jalankan alur skill `mattpocock-skills:setup-matt-pocock-skills` dengan jawaban yang
  sudah diputuskan owner, tanpa bertanya lagi: tracker **GitHub** (`CallMeSon/Bridgecast`, flag
  "PRs as a request surface" off), **label default** (`needs-triage`, `needs-info`,
  `ready-for-agent`, `ready-for-human`, `wontfix`), domain docs **single-context**.
- [ ] **Step 2:** Template issue `feature.md` = format Worker Brief: `## Goal`, `## Scope & files`,
  `## UI/UX & behavior` (loading, empty, error, success), `## Technical constraints` (library yang
  disetujui, non-goals), `## Definition of done` (3-5 checkbox), `## Features touched` (`F-nnn`, atau
  "New: F-nnn"). Label otomatis `enhancement`, `needs-triage`. Template `bug.md`: `## What happened`,
  `## Expected`, `## Steps to reproduce`, `## Platform` (Windows / Linux / macOS, versi Bridgecast),
  `## Features touched`. Label otomatis `bug`, `needs-triage`.
- [ ] **Step 3:** Buat label yang belum ada dengan `gh label create` (`bug` dan `enhancement` sudah
  ada di GitHub secara default; cek dengan `gh label list`). Jangan hapus label yang ada.
- [ ] **Step 4:** Baris pertama template PR: komentar `<!-- First line: Fixes #n, Part of #n or Related to #n. -->`.
- [ ] **Step 5:** Commit `docs: GitHub Issues ticketing for agents (templates, labels, tracker config)`.

---

## Fase 2: Inventory fitur (PR 2)

### Task 2.1: `scripts/check-features.mjs`

**Files:**
- Create: `scripts/check-features.mjs`
- Create: `scripts/check-features.test.mjs`
- Create: `scripts/fixtures/features/` (repo mini untuk test: `FEATURES.md`, file kode palsu, e2e palsu,
  `docs/test-checklist.md` palsu)
- Modify: `vitest.config.ts` (tambah `scripts/**/*.test.mjs` ke `include`)
- Modify: `package.json` (script `"check:features": "node scripts/check-features.mjs"`)

**Interfaces:**
- Produces:
  - `parseFeatures(markdown: string): { features: Feature[], problems: Problem[] }`
  - `checkFeatures(rootDir: string): Problem[]` (membaca `<rootDir>/FEATURES.md`)
  - `Feature = { id: string, title: string, status: 'active' | 'windows-only' | 'removed', area: string,
    behavior: string[], code: string[], tests: string[], manual: string[], spec: string[],
    changed: string[], removed: string | null }`
  - `Problem = { id: string | null, message: string }`
  - CLI: tanpa masalah → exit 0 dan cetak `features: <n> ok`; ada masalah → cetak satu baris per masalah
    `F-nnn: <message>` (atau `FEATURES.md: <message>`) dan exit 1.
- Format entri persis seperti spec 5.1. Rujukan test: path file, atau `path › "substring"`.

- [ ] **Step 1: Tulis test gagal** di `scripts/check-features.test.mjs`, masing-masing memakai fixture:
  - `valid inventory passes` → `checkFeatures(fixture)` sama dengan `[]`
  - `CRLF file parses the same as LF` → hasil `parseFeatures` identik untuk teks yang sama
  - `duplicate id is reported` → problem dengan id `F-001` dan pesan berisi `duplicate`
  - `missing field is reported` (entri tanpa `Status`) → pesan berisi `Status`
  - `missing code path is reported` → pesan berisi path yang hilang
  - `renamed file with updated entry passes`; `stale path after rename fails`
  - `e2e reference matches a literal check message`, termasuk pesan yang berisi `'`, `` ` `` dan `›`
  - `e2e reference with no matching check fails`
  - `manual heading must match a ## line exactly` (lolos untuk "Clicker saat Bridgecast di latar belakang (Windows)", gagal untuk tanpa "(Windows)")
  - `active feature without Tests fails`
  - `windows-only feature without Manual fails`
  - `removed feature without approval line fails`; `removed feature with "Removed: <date>, approved by owner (...)" passes`
  - `folder path in Code passes`; `glob in Code fails`
- [ ] **Step 2:** `npx vitest run scripts/check-features.test.mjs` → FAIL (module tidak ada).
- [ ] **Step 3:** Implementasi `parseFeatures` dan `checkFeatures` di `scripts/check-features.mjs`.
  Entri dimulai `### F-nnn <title>`; field adalah baris `- Name: value` atau `- Name:` diikuti
  sub-bullet. Path dipisah koma. Glob = path berisi `*`, `?` atau `[`.
- [ ] **Step 4:** Test → PASS. `npm test` → PASS.
- [ ] **Step 5:** Commit `feat(tooling): check FEATURES.md against code, tests and the field checklist`.

### Task 2.2: `FEATURES.md` dari `PRODUCT.md`

**Files:**
- Create: `FEATURES.md`
- Modify: file e2e yang check-nya dirujuk tapi pesannya dinamis (beri awalan literal stabil saja,
  jangan ubah kondisinya)

**Interfaces:**
- Consumes: format dan CLI dari Task 2.1.

- [ ] **Step 1:** Header `FEATURES.md`: satu paragraf (apa file ini, aturan dari spec 5.1 dan 5.3
  dalam 5-8 bullet), lalu entri. Urutkan per area: Show controls, Output (HDMI, OMT, NDI, Canvas,
  Sound), Decks (import, Native, Vector, Still, video, image, web), Library dan event (Home, tabs,
  sections, New event), Settings, Clicker, Layout dan dock, Update dan tour, Platform (Linux
  LibreOffice, macOS, desktop guard).
- [ ] **Step 2:** Tulis entri untuk setiap fitur dari `PRODUCT.md` "Operating Context" dan
  "Capabilities and Constraints", ditambah fitur yang ada di kode tapi tidak di `PRODUCT.md`
  (transport bar, audio mixer, dockable layout, pop-out, exclusive clicker keys; lihat spec dan plan
  2026-11-27 s/d 2026-11-29). `Tests` merujuk test yang sudah ada; `Manual` merujuk heading
  `docs/test-checklist.md`.
- [ ] **Step 3:** Buat tabel pemetaan di deskripsi PR: setiap paragraf `PRODUCT.md` → ID `F-nnn`.
  Tidak boleh ada paragraf tanpa ID.
- [ ] **Step 4:** `npm run check:features` → daftar fitur `active` tanpa `Tests` adalah daftar kerja
  Task 2.3. Commit `docs: FEATURES.md inventory from PRODUCT.md`.

### Task 2.3: Test untuk kontrol show yang belum terjaga

**Files:**
- Modify: `e2e/smoke.mjs` dan/atau suite e2e yang sesuai area
- Modify: `FEATURES.md` (`Tests`)

- [ ] **Step 1:** Prioritas: transport bar (Prev, posisi, Next, Freeze, KV, Black terlihat), tally
  states, Freeze/unfreeze, Black, KV, Next/Prev, D/Shift+D, N/Shift+N, Off air dengan konfirmasi,
  clicker chip, Settings yang menyimpan perubahan (nilai bertahan setelah dialog ditutup dan dibuka
  lagi). Untuk setiap fitur `active` tanpa test: tambahkan satu `check(...)` dengan pesan literal
  yang menjelaskan perilakunya, lalu rujuk dari entri.
- [ ] **Step 2:** Fitur yang hanya bisa dicek di Windows asli: status `windows-only` dengan `Manual`.
- [ ] **Step 3:** `npm run check:features` → exit 0. Suite e2e yang diubah lolos di
  `xvfb-run`.
- [ ] **Step 4:** Commit `test(e2e): guard show controls named in FEATURES.md`.

### Task 2.4: Cek inventory di CI

**Files:**
- Modify: `.github/workflows/ci.yml` (langkah `Feature inventory`, `npm run check:features`,
  sebelum `Typecheck`)

- [ ] **Step 1:** Tambah langkah. Buktikan di PR: commit sementara yang menghapus
  `src/renderer/src/components/TransportBar.tsx` membuat langkah ini merah dengan baris
  `F-nnn: ... TransportBar.tsx ...`; lalu revert commit itu. Tempel tautan run merah di PR.
- [ ] **Step 2:** CI hijau. Commit `ci: check the feature inventory`.

---

## Fase 3: Dokumen panduan dan skill (PR 3)

### Task 3.1: `AGENTS.md`, `CLAUDE.md`, `PRODUCT.md`

**Files:**
- Create: `AGENTS.md`
- Modify: `CLAUDE.md` (jadi satu baris `@AGENTS.md`)
- Modify: `PRODUCT.md`

- [ ] **Step 1:** `AGENTS.md` = isi `CLAUDE.md` sekarang (termasuk blok `## Agent skills` dari
  Task 1.4; `docs/agents/*` tetap di tempatnya), dengan bagian baru paling atas
  `## Start here`: (1) baca entri `FEATURES.md` untuk fitur yang disentuh; (2) muat skill
  `bridgecast-workflow`, dan `bridgecast-ui` untuk perubahan UI; (3) perubahan atau penghapusan
  perilaku butuh persetujuan owner; (4) `npm run check:features`, `typecheck`, `test`, `lint` sebelum
  push. Bagian `## Working in this repo` merujuk `docs/superpowers/plans/README.md`.
- [ ] **Step 2:** `PRODUCT.md`: pertahankan Platform, Users, Product Purpose, Positioning, Operating
  Context (workflow dan keys), Brand Commitments, Evidence on Hand, Product Principles,
  Accessibility. Ganti isi "Capabilities and Constraints" dengan ringkasan 5-10 baris + tautan ke
  `FEATURES.md`. Hapus paragraf Linux yang dobel. Perbaiki "Not built yet" redesign sesuai keadaan
  `main`.
- [ ] **Step 3:** Cek tidak ada informasi hilang: setiap kalimat yang dihapus dari `PRODUCT.md` ada
  di `FEATURES.md` (pakai tabel pemetaan Task 2.2). `npm run check:features` → exit 0.
- [ ] **Step 4:** Commit `docs: AGENTS.md as the agent guide; PRODUCT.md as the PRD`.

### Task 3.2: Skill `bridgecast-workflow`

**Files:**
- Create: `.claude/skills/bridgecast-workflow/SKILL.md`

- [ ] **Step 1:** Frontmatter `name: bridgecast-workflow`, `description` yang memicu skill untuk
  setiap perubahan kode di Bridgecast (bug fix, fitur, perubahan perilaku, UI). Isi: tabel jenis
  perubahan dari spec 5.3, lalu tujuh langkah spec 5.6 sebagai perintah. Maksimal ~120 baris.
  Muat skill `mattpocock-skills:writing-for-agents` saat menulis.
- [ ] **Step 2:** Commit `docs(skill): bridgecast-workflow`.

### Task 3.3: Skill `bridgecast-ui`

**Files:**
- Create: `.claude/skills/bridgecast-ui/SKILL.md`

- [ ] **Step 1:** Frontmatter `name: bridgecast-ui`, `description` untuk setiap perubahan UI di
  `src/renderer`. Isi spec 5.7 dan 11: urutan sumber komponen; token dari `DESIGN.md`; pola wajib
  (Save + Cancel atau autosave dengan "Saved", state loading/empty/error/disabled-on-air, keyboard,
  kontrol show tidak boleh disembunyikan); verifikasi screenshot light dan dark. Daftar komponen
  `components/ui` yang ada diambil dari kode nyata. Maksimal ~150 baris.
- [ ] **Step 2:** Commit `docs(skill): bridgecast-ui`.

### Task 3.4: Tutup plan

- [ ] **Step 1:** Update baris plan ini di `docs/superpowers/plans/README.md` → `MERGED` dengan nomor
  PR ketiganya.
- [ ] **Step 2:** CI hijau. Commit `docs: mark the dev workflow plan merged`.

---

## Fase 4: Pengaman user-level (PR 4a-4c, setelah fase 2 merge; spec 5.10)

Fase 4 dipecah jadi tiga PR supaya tiap PR bisa ditolak sendiri. Detail langkah ditulis sebagai
Worker Brief saat fase 2 merge, karena bergantung pada `FEATURES.md` yang nyata.

### Task 4.1 (PR 4a): Console & crash guard + journey operator
- Helper bersama di `e2e/` yang dipasang di setiap `electron.launch`: kumpulkan `console` type
  `error`, `pageerror`, `crash` dari semua jendela; gagal di akhir suite. Daftar izin
  `e2e/allowed-console-errors.json` (`{ pattern, reason }[]`).
- Journey (a)-(d) spec 5.10 sebagai `e2e/journey-*.mjs`, masuk `test:e2e:all`, dirujuk `FEATURES.md`.
- DoD: suite yang ada tetap hijau (atau error yang terungkap diperbaiki / dicatat dengan alasan);
  demonstrasi di PR: `console.error` sengaja → CI merah.

### Task 4.2 (PR 4b): Visual regression
- Tambah `@playwright/test` (versi sama dengan `playwright` terpasang) sebagai dev dependency.
  `playwright.config.ts` di root khusus visual: `testDir: 'e2e/visual'`, `snapshotPathTemplate`
  dengan `{platform}`, satu worker.
- Satu spec per layar spec 5.10 butir 3, light dan dark, area dinamis di-mask. Script
  `test:visual` dan `test:visual:update`. Masuk job `check`.
- DoD: baseline `linux` ter-commit; PR demonstrasi: menyembunyikan transport bar → CI merah dengan
  diff; skill `bridgecast-ui` diupdate dengan cara update baseline.

### Task 4.3 (PR 4c): CI Windows + soak malam
- Job `check-windows` (`windows-latest`) di `ci.yml`: typecheck, unit, e2e tanpa PowerPoint/HDMI,
  `test:visual` dengan baseline `win32` (dibuat di PR ini dari runner, di-review owner).
- `.github/workflows/nightly.yml`: cron harian, `test:e2e:soak`; gagal → `gh issue create` dengan
  label `bug`, `needs-triage`.
- DoD: kedua job hijau; status `check-windows` siap dijadikan required oleh owner.

### Task 4.4: Loop self-improve (Architect, bukan worker)
- Setelah 4a-4c merge: Architect membuat dua automation Orca mingguan (audit → issue; Guardian QA
  dengan `FEATURES.md`), dengan konfirmasi owner atas jadwal dan tempat hasilnya.

## Langkah manual owner (setelah PR 1 merge)

- GitHub > Settings > Branches > `main`: require status check `check` sebelum merge.
