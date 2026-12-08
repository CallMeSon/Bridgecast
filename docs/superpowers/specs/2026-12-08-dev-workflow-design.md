# Workflow dev Bridgecast: inventory fitur, gerbang CI, skill workflow dan UI

Tanggal: 2026-12-08. Status: draf, menunggu persetujuan owner.
Pendekatan dipilih owner: **B** (inventory fitur + gerbang otomatis).

## 1. Maksud dan alasan

Bug yang tidak seharusnya ada terus lolos ke user. Penyebabnya bukan kurang dokumen (repo sudah punya
`CLAUDE.md`, `PRODUCT.md`, `DESIGN.md`, 18 spec, 28 plan, 23 note), tapi **verifikasi**:

- Agent tidak tahu fitur apa saja yang ada dan bagaimana seharusnya bekerja, jadi menganggap task
  benar padahal melenceng dari spec.
- Fitur yang sudah baik rusak atau hilang diam-diam saat perubahan besar (contoh nyata: control bar
  hilang saat migrasi Untitled UI di `ui-v2`).
- Perubahan fitur sering tidak tercatat, jadi agent berikutnya tidak tahu fitur itu ada.
- Pola UI tidak konsisten (contoh nyata: layar pengaturan tanpa tombol simpan, user bingung).
- Tidak ada gerbang: repo tidak punya CI yang menjalankan typecheck, test atau e2e pada PR. Workflow
  yang ada hanya `mac.yml` (build rilis macOS) dan `site.yml` (situs rilis). Lint punya 8 error yang
  "diterima".

Tujuan: satu workflow yang dipakai owner dan semua agent (Claude, Antigravity, OpenCode) sehingga
perubahan yang merusak fitur, sistem atau tampilan ketahuan **sebelum masuk `main`**, bukan saat
user memakai aplikasi.

## 2. Goals, non-goals, anti-goals

Goals:

1. Satu daftar fitur (`FEATURES.md`) yang menjadi sumber kebenaran: setiap fitur, perilaku wajibnya,
   letak kodenya, dan test yang menjaganya.
2. Fitur tidak bisa hilang diam-diam: menghapus atau mengubah fitur harus tercatat dan disetujui owner.
3. Setiap PR ke `main` lewat CI yang wajib hijau.
4. Skill `bridgecast-workflow`: jalur kerja agent dari brief sampai PR, dengan verifikasi per fitur.
5. Skill `bridgecast-ui`: aturan sumber komponen dan pola layar, supaya UI rapi dan konsisten.
6. Setiap PR menyebut apa yang **tidak** dicek ("Not checked").

Non-goals:

- Lint custom gaya fikes (anti-slop, design lint, baseline per aturan). Terlalu berat untuk solo dev;
  bisa ditambah nanti.
- `AGENTS.md` per folder.
- Menulis ulang isi spec dan plan lama.
- Test otomatis untuk perilaku khusus Windows (PowerPoint bridge, WebView2, key hook, NDI asli).
  Itu tetap lewat `docs/test-checklist.md`, tapi kini ditautkan dari inventory.
- Melanjutkan migrasi Untitled UI (ditahan, lihat bagian 7).

Anti-goals (gagal walau "jalan"):

- Inventory yang tidak dicek mesin: kalau bisa basi tanpa ada yang merah, ia akan basi.
- CI yang merah terus lalu diabaikan. Merah harus berarti "jangan merge".
- Proses yang begitu berat sehingga owner melewatinya untuk bug fix kecil.
- Informasi di `PRODUCT.md` hilang saat dipindah ke `FEATURES.md`.

## 3. Batasan

- Platform rilis Windows; dev dan CI di Linux. E2E jalan di Linux lewat `xvfb-run` (sudah dipakai,
  lihat `CLAUDE.md`). Jalur khusus Windows memakai fake (`PPT_ENGINE_FAKE`, `PPT_OMT_FAKE`,
  `PPT_NDI_FAKE`, `PPT_KEY_HOOK_FAKE`).
- E2E adalah script Node + Playwright di `e2e/*.mjs` dengan helper `check(cond, msg)`. Pesan `msg`
  adalah nama check yang bisa dirujuk dari inventory.
- Tidak menambah dependency baru untuk workflow ini. Script cek ditulis dalam Node (`.mjs`) tanpa
  library tambahan.
- Library UI di `main` hari ini: `@base-ui/react` 1.9.0 + Tailwind 4 (`tailwindcss`,
  `@tailwindcss/vite`, `tailwind-merge`), komponen di `src/renderer/src/components/ui` (25 komponen),
  ditambah `@radix-ui/react-slider`. `CLAUDE.md`: "A new control is a `ui` component, not a class in
  `app.css`". `ui-v2` menambah `react-aria-components` dan `@fontsource-variable/inter` untuk
  Untitled UI; belum ada di `main`. Library lain butuh persetujuan owner.
- Dark palette "Tuning B" dikunci (`CLAUDE.md`).
- Commit hanya dengan identitas di `CLAUDE.md`, dan hanya bila owner mengizinkan.

## 4. Pendekatan yang ditimbang

| | Isi | Trade-off |
|---|---|---|
| A. Dokumen saja | PRD rapi, `AGENTS.md`, satu skill | Cepat. Tapi masalahnya justru agent mengabaikan dokumen; tanpa gerbang, kasus control bar terulang. |
| **B. Inventory + gerbang (dipilih)** | `FEATURES.md` dicek script, CI di PR, template PR, dua skill | Sekitar seminggu. Beberapa fitur perlu e2e baru. Menangkap fitur hilang secara mekanis. |
| C. Gaya penuh fikes | B + lint custom, baseline, `AGENTS.md` per folder | Paling ketat, tapi dibuat untuk tim; biaya rawat besar untuk solo dev dan migrasi tertahan lama. |

Owner memilih B pada 2026-12-08.

## 5. Desain

### 5.1 Inventory fitur: `FEATURES.md` (root repo)

Satu entri per fitur yang bisa dilihat atau dipakai operator. Format tetap supaya bisa di-parse:

```markdown
### F-014 Transport bar
- Status: active
- Area: operator / Program column
- Behavior:
  - Prev, posisi, Next, Freeze, KV, Black selalu tampil di bawah monitor Program.
  - Tombol disabled saat tidak ada deck; tidak pernah hilang.
- Code: src/renderer/src/components/TransportBar.tsx, src/renderer/src/components/transport.ts
- Tests:
  - src/renderer/src/components/transport.test.ts
  - e2e/smoke.mjs › "transport bar shows Prev, Next, Freeze, KV, Black"
- Manual: docs/test-checklist.md › "Jendela operator yang didesain ulang (Windows)"
- Spec: docs/superpowers/specs/2026-10-06-ppt-share-design.md
- Changed: 2026-11-27 live sound controls added (spec 2026-11-27-live-sound-controls-design.md)
```

Aturan:

- `Status`: `active` | `windows-only` (perilaku asli hanya dicek manual) | `removed`.
- `removed` wajib punya baris `Removed: <tanggal>, approved by owner (<alasan atau link>)`.
- Setiap fitur `active` wajib punya minimal satu `Tests`. Fitur `windows-only` wajib punya `Manual`
  dan, bila ada fake, minimal satu `Tests` untuk jalur fake.
- `Changed` adalah log perubahan perilaku fitur itu, satu baris per perubahan, terbaru di bawah.
- ID `F-nnn` tidak pernah dipakai ulang.

Isi awal diturunkan dari `PRODUCT.md` (bagian "Capabilities and Constraints" dan "Operating
Context"), `CLAUDE.md`, dan heading `docs/test-checklist.md`. **Setiap kalimat perilaku di
`PRODUCT.md` harus berakhir di salah satu entri** (lihat anti-goal).

### 5.2 Script cek: `scripts/check-features.mjs` (`npm run check:features`)

Gagal (exit non-zero, menyebut ID fitur dan masalahnya) bila:

1. Entri tidak lengkap atau formatnya salah, atau ID dobel.
2. Path di `Code`, `Tests`, `Manual`, `Spec` tidak ada. **Ini yang menangkap kasus control bar**:
   menghapus `TransportBar.tsx` tanpa menandai F-014 `removed` membuat CI merah.
3. Rujukan e2e `file › "pesan"` tidak ditemukan sebagai string pesan `check(...)` di file itu.
   Rujukan heading `Manual` tidak ada di `docs/test-checklist.md`.
4. Fitur `active` tanpa `Tests`, atau `removed` tanpa baris persetujuan.

Script ini punya test sendiri (Vitest, node environment, sesuai konvensi repo).

Detail pencocokan:

- `Code` boleh berisi file atau folder, tidak boleh glob.
- Perubahan kode dan entri inventory masuk **PR yang sama**. Memindah atau menghapus file berarti
  mengupdate `Code` di PR itu juga.
- Rujukan e2e dicocokkan sebagai substring literal pesan `check(...)`. Sekitar 10% check di `e2e/`
  memakai template string dinamis; untuk yang dirujuk inventory, builder memberi pesan itu awalan
  literal yang stabil, lalu inventory merujuk awalan tersebut.
- Satu entri = satu fitur yang terlihat operator, boleh berisi banyak bullet perilaku. Kalimat
  `PRODUCT.md` yang berkaitan boleh digabung dalam satu entri. Cakupan "setiap kalimat masuk entri"
  dicek manual di PR fase 2 lewat tabel pemetaan (kalimat atau paragraf `PRODUCT.md` ke `F-nnn`),
  bukan oleh script.

### 5.3 Jenis perubahan dan jalurnya

| Jenis | Sebelum coding | Wajib di PR |
|---|---|---|
| Bug fix | Cari entri fitur yang terdampak | Test regresi yang gagal sebelum fix; entri `Tests` diupdate bila test baru |
| Ubah perilaku / melenceng dari spec | Update spec + entri `FEATURES.md` dulu, **owner menyetujui**, baru coding | Entri dan `Changed` diupdate di PR yang sama |
| Fitur baru | Worker Brief + entri baru `F-nnn` (status `active`) | Test baru yang dirujuk entri |
| UI saja | Cari entri fitur di layar itu; muat skill `bridgecast-ui` | Screenshot light dan dark; check e2e fitur di layar itu tetap lolos |
| Hapus fitur | Owner menyetujui secara eksplisit | Entri `removed` dengan baris persetujuan |

Perubahan yang tidak menyentuh perilaku (refactor, tooling, docs) tidak butuh entri, tapi tetap
lewat CI.

### 5.4 Template PR: `.github/pull_request_template.md`

Bagian wajib: **Problem**, **Change** (satu bullet per perilaku), **Features touched** (ID `F-nnn`
atau "None"), **Design changes** ("None" bila tidak ada), **UI component source** (checklist seperti
fikes: reuse / react-aria atau Untitled UI / custom dengan persetujuan / tidak ada), **Verification**
(test yang dijalankan, screenshot), diakhiri **"Not checked: ..."**, dan **Merge danger** (two-way
atau one-way door, blast radius).

### 5.5 CI: `.github/workflows/ci.yml`

- Trigger: `pull_request` ke `main` (draft dilewati) dan `push` ke `main`.
- Satu job `check` di `ubuntu-latest`, Node 22 (sama dengan `mac.yml`), `npm ci`, lalu berurutan:
  `npm run check:features`, `npm run typecheck`, `npm test`, `npm run lint`, lalu
  `xvfb-run -a -s '-screen 0 2560x1440x24' npm run test:e2e:all`.
- Lint: 8 error lama diperbaiki di fase 1 sehingga `npm run lint` bersih dan error baru membuat
  merah. Bila ada yang tidak bisa diperbaiki tanpa mengubah perilaku, builder boleh memakai daftar
  pengecualian per file yang eksplisit, dan menyebutnya di PR.
- E2E yang gagal karena flaky tidak di-skip diam-diam: diperbaiki, atau dikeluarkan dari
  `test:e2e:all` dengan alasan di PR dan baris `BLOCKED` di `docs/superpowers/plans/README.md`
  (sebelum fase 2, inventory belum ada).
- E2E tanpa retry otomatis. Batas waktu job 30 menit. Bila lebih lama, builder memecah e2e ke
  beberapa langkah atau job; semuanya tetap wajib lolos.
- Job yang sama jalan pada `push` ke `main`, untuk menangkap push langsung atau merge yang melewati
  gerbang.
- Owner mengaktifkan branch protection di `main` dengan `check` sebagai required status (langkah
  manual owner, bagian 8).

Perbaikan terkait: `site.yml` gagal di setiap tag rilis (0.3.0, 0.4.0, 0.4.1) karena
`Tag "vX.Y.Z" is not allowed to deploy to github-pages due to environment protection rules`. Run
`schedule` sesudahnya sukses, jadi kegagalan ini hanya noise. Perbaikan: hapus trigger
`release: published` (rilis sudah tertangkap lewat `workflow_run` dari `macOS build` dan cron), atau
izinkan tag `v*` di environment `github-pages`. Builder memilih yang pertama kecuali owner
menolaknya. Tujuannya: merah di Actions selalu berarti sesuatu.

### 5.6 Skill `bridgecast-workflow`

Lokasi: `.claude/skills/bridgecast-workflow/SKILL.md`, dirujuk dari `AGENTS.md` supaya agent non-Claude
juga membacanya. Isi (ringkas, perintah, bukan esai):

1. Klasifikasikan perubahan (tabel 5.3).
2. Baca entri `FEATURES.md` untuk semua fitur di file atau layar yang disentuh, sebelum coding.
3. Bila perubahan mengubah perilaku yang tercatat: berhenti dan minta persetujuan owner, jangan
   mengubah diam-diam.
4. Implementasi.
5. Verifikasi: jalankan test yang dirujuk setiap fitur yang tersentuh, `npm run check:features`,
   typecheck, `npm test`; untuk UI juga skill `bridgecast-ui` bagian verifikasi.
6. Update `FEATURES.md` (entri, `Tests`, `Changed`) di commit yang sama.
7. Isi template PR, termasuk "Not checked". Tidak boleh menulis "selesai" untuk perilaku yang tidak
   dicek.

### 5.7 Skill `bridgecast-ui`

Lokasi: `.claude/skills/bridgecast-ui/SKILL.md`. Polanya meniru `fikes-web-design`, disesuaikan:

- **Sumber komponen, berurutan**: komponen yang sudah ada di `src/renderer/src/components/ui`,
  lalu primitive dari library yang disetujui (lihat bagian 11, pertanyaan terbuka), lalu komponen
  custom hanya dengan persetujuan owner. Kontrol baru selalu jadi komponen `ui`, bukan class di
  `app.css`. Tidak ada library UI baru tanpa persetujuan.
- **Token**: warna, radius, tipografi dari `DESIGN.md`; tidak ada nilai warna lepas di komponen.
  Dark palette "Tuning B" tidak diubah.
- **Pola wajib**:
  - Dialog dan settings: tombol Save + Cancel eksplisit, **atau** autosave dengan feedback "Saved"
    yang terlihat. Tidak boleh ada form tanpa salah satunya.
  - Setiap layar dan kontrol punya state loading, empty, error (menyebut masalah dan cara pulih,
    sesuai `PRODUCT.md`), dan disabled-saat-on-air bila relevan.
  - Semua bisa dioperasikan dengan keyboard; fokus terlihat; state tidak hanya lewat warna.
  - Kontrol show (transport, tally, Freeze/Black/KV) tidak boleh disembunyikan, dipindah atau
    digabung tanpa entri `Changed` yang disetujui.
- **Verifikasi**: screenshot light dan dark dari layar yang diubah, dilampirkan di PR; check e2e
  fitur di layar itu lolos. Bila `gallery:capture` dari `ui-v2` sudah masuk `main`, pakai itu;
  sebelum itu, screenshot lewat Playwright di e2e yang ada.

Detail daftar komponen dan contoh kode diisi builder dari kode nyata, bukan dikarang.

**Aturan Untitled UI (disetujui owner 2026-12-08).** Penyebab yang ditemukan di `ui-v2`: Untitled UI
di-copy ke repo (bukan paket npm), jadi agent hanya melihat komponen yang sudah ada di
`components/ui-v2`; brief migrasi menyuruh port manual dari clone repo; `components/ui` (Base UI) dan
`components/ui-v2` hidup bersama dan `components.json` mengarahkan alias `ui` ke Base UI; aturan owner
hanya ada di chat.

- **Katalog** `docs/ui/untitled-catalog.md`: setiap komponen Untitled UI React (base + application)
  dengan status `in repo` (path) | `available` (perintah add) | `not used` (alasan). Wajib dicek
  sebelum membuat komponen apa pun.
- **Tambah hanya lewat CLI**: `npx untitledui@latest add <nama>`, hasilnya di `components/ui-v2`.
  Modifikasi yang diizinkan setelah add: ikon ke `@untitledui/icons` (atau custom SVG fallback yang
  mengikuti gaya Untitled bila tidak ada di set gratis; ikon Untitled CLI bawaan dilarang) dan
  token warna dari tema. String kelas tampilan tidak diedit.
- **State boleh, tampilan tidak**: perilaku dan state diubah lewat props atau wrapper di luar file
  komponen. Perubahan tampilan komponen Untitled = perubahan desain, wajib persetujuan owner dan
  tercatat di bagian "Design changes" PR.
- **Guard test**: import `react-aria-components` di luar `components/ui-v2` membuat test gagal
  (primitive selalu lewat komponen Untitled). Daftar pengecualian eksplisit dengan alasan.
- **Galeri komponen**: setiap komponen `ui-v2` masuk visual regression (fase 4b) dalam state utamanya,
  sehingga perubahan kelas tampilan menjadi diff.
**Aturan taste (disetujui owner 2026-12-08).** UI terlihat "generated" karena agent menyusun layar
sendiri dengan default generik. `DESIGN.md` kuat di token tapi tidak punya pola komposisi, mockup
yang disetujui (`.superpowers/ui-v2-canvas/ds2`) ada di folder gitignored sehingga worker tidak
melihatnya, tidak ada daftar larangan, dan tidak ada pembanding.

- **Layar referensi**: `docs/ui/reference/` berisi screenshot layar yang disetujui (light dan dark)
  dan salinan mockup `ds2` yang di-commit. Layar baru atau yang diubah wajib menyebut referensi
  terdekat dan mengikutinya.
- **Komponen pola**: komposisi siap pakai (`PanelSection`, `SettingsRow`, `ToolbarRow`,
  `DialogFooter` dengan Save/Cancel, dst.) di atas komponen Untitled. Agent merakit dari pola, tidak
  men-style sendiri. Dibangun saat migrasi dilanjutkan (bagian dari rencana migrasi); skill
  menyebutnya begitu ada.
- **Daftar larangan di `DESIGN.md`**: nilai arbitrer Tailwind (`p-[13px]`, `text-[15px]`), shadow
  atau gradient di luar token, card di dalam panel, teks penjelasan tambahan, ikon di setiap label,
  radius di atas token. Yang bisa dicek mesin (nilai arbitrer, gradient, shadow non-token) dicek
  guard test.
- **Mockup dulu**: layar baru atau perubahan besar butuh mockup yang disetujui owner sebelum coding.
- **Critique sebelum PR**: PR UI melewati critique (skill `impeccable`, mode critique) terhadap
  referensi, lalu screenshot before/after di PR. Visual regression menjaga sesudahnya.

**Ikon (disetujui owner 2026-12-08).** Sumber utama: `@untitledui/icons` versi gratis (line, grid 24,
stroke 2). Menggantikan Phosphor yang dipilih spec `ui-v2` (`dd97441`); penggantian 17 file Phosphor,
guard test, dan bagian Icons di `DESIGN.md` dikerjakan saat migrasi dilanjutkan. State live yang dulu
memakai Phosphor `fill` memakai shape atau badge terisi. Tidak ada pack lain (Phosphor, Lucide,
dst.) di UI baru.

Fallback bila ikon tidak ada di set gratis (diputuskan owner 2026-12-08): **ikon custom yang dibuat
mengikuti gaya Untitled**, bukan pack lain.
- Lokasi: `src/renderer/src/components/icons/custom/`, satu file per ikon, di-export bersama ikon
  Untitled dari satu modul ikon supaya pemakai tidak tahu bedanya.
- Gaya wajib: `viewBox="0 0 24 24"`, `fill="none"`, `stroke="currentColor"`, `strokeWidth` 2,
  `strokeLinecap` dan `strokeLinejoin` `round`, padding visual ~2 px seperti ikon Untitled; API sama
  (`size` default 24, `color`, `className`, `aria-hidden`).
- Sebelum membuat: cek nama dan sinonim di set Untitled gratis; catat di PR bahwa ikon tidak ada.
- Persetujuan: setiap ikon custom tampil di galeri ikon berdampingan dengan ikon Untitled tetangganya
  (screenshot di PR, light dan dark, 16/20/24 px) dan disetujui owner; galeri masuk visual regression.

- **Satu library**: saat migrasi dilanjutkan, alias `ui` di `components.json` dipindah ke `ui-v2` dan
  Base UI dihapus bertahap (bagian dari rencana migrasi, bukan workflow ini).

### 5.8 Struktur dokumen panduan agent

- `AGENTS.md` (baru) jadi panduan utama untuk semua agent: "Start here" (baca `FEATURES.md`, muat
  skill), perintah, invariant penting (never black, never desktop; perubahan fitur lewat inventory),
  dan aturan commit. Isi `CLAUDE.md` sekarang dipindah ke sini.
- `CLAUDE.md` jadi satu baris `@AGENTS.md`, supaya Claude, Antigravity dan OpenCode membaca hal yang
  sama.
- `PRODUCT.md` dipangkas jadi PRD: users, purpose, positioning, operating context, principles,
  accessibility, brand. Detail per fitur pindah ke `FEATURES.md`; `PRODUCT.md` menautkannya.
  Paragraf Linux yang dobel dihapus; info basi (redesign "Not built yet") diperbaiki.
- `docs/superpowers/plans/README.md` (baru): tabel status plan (TODO / IN PROGRESS / DONE /
  MERGED / BLOCKED / REJECTED), seperti `plans/README.md` di fikes.

### 5.9 Ticketing: GitHub Issues (disetujui owner 2026-12-08)

- Tracker: GitHub Issues di `CallMeSon/Bridgecast` (sudah dipakai: #1, #6, #9). Bukan Linear.
- Isi issue fitur = Worker Brief (Goal, Scope & files, UI/UX & behavior, Technical constraints,
  Definition of done) + `Features touched`. Issue bug: apa yang terjadi, harapan, langkah, platform,
  `Features touched`.
- Label: `bug` / `enhancement` + state `needs-triage`, `needs-info`, `ready-for-agent`,
  `ready-for-human`, `wontfix`.
- Baris pertama PR: `Fixes #n`, `Part of #n` atau `Related to #n`.
- Skill `mattpocock-skills` `triage` (bug masuk) dan `to-tickets` (memecah spec besar) dikonfigurasi
  lewat `setup-matt-pocock-skills` ke GitHub; konfigurasinya di `docs/agents/`.
- `FEATURES.md` tetap sumber kebenaran fitur; issue mencatat perubahan terhadapnya.

### 5.10 Pengaman user-level dan loop self-improve (fase 4, disetujui owner 2026-12-08)

Celah hari ini: screenshot e2e diambil tapi tidak dibandingkan; e2e hanya di Linux padahal user di
Windows; test per fitur, bukan alur operator; `console.error` dan exception renderer tidak
menggagalkan test.

1. **Console & crash guard**: setiap suite e2e gagal bila ada `console.error`, `pageerror`, atau
   renderer/child process crash di jendela mana pun, kecuali pola yang tercatat di daftar izin
   eksplisit (satu file, setiap pola dengan alasan).
2. **Journey operator**: alur penuh yang dijalankan seperti operator, masing-masing satu file, dirujuk
   dari `FEATURES.md`: (a) event baru → import PDF+PPTX → take → Next/Prev → Freeze → Black → KV →
   Off air; (b) web deck → Prepare → take → HOLD → Resume; (c) Settings dan dialog → ubah → Save →
   tutup → buka lagi, nilai bertahan; (d) sections + auto advance + clicker keys.
3. **Visual regression**: `@playwright/test` (dev dependency baru yang disetujui owner; satu-satunya)
   dengan `toHaveScreenshot` untuk layar utama di light dan dark: console (Program, transport bar,
   strip, panel kanan), Home, Settings, New event, header popovers, output HDMI window. Baseline
   per platform (`{platform}` di path). Perubahan tampilan yang disengaja = baseline diupdate di PR
   yang sama, dengan before/after di PR. Area dinamis (waktu, meter audio, frame video) di-mask.
4. **CI Windows**: job `check-windows` di `windows-latest` menjalankan e2e yang tidak butuh PowerPoint
   asli atau display kedua, plus visual regression baseline `win32`. PowerPoint asli dan HDMI nyata
   tetap `windows-only` + checklist manual.
5. **Soak malam**: workflow terjadwal harian menjalankan `test:e2e:soak`; gagal = issue otomatis
   `bug` + `needs-triage`.
6. **Loop self-improve**: automation Orca mingguan menjalankan (a) agent audit yang membuat issue
   `needs-triage` berformat Worker Brief, tidak menyentuh kode; (b) bot Guardian sebagai QA yang
   menjalankan app (Orca computer-use) dengan `FEATURES.md` sebagai skrip uji dan membuat issue
   untuk yang janggal. Owner memindahkan issue ke `ready-for-agent`; worker mengerjakan satu issue =
   satu PR; CI + review Guardian; owner merge.
7. **Batas otonomi agent**: tanpa izin (tetap lewat PR + CI): bug fix + test regresi, test baru,
   performa, refactor tanpa perubahan perilaku, rapikan UI sesuai `bridgecast-ui`. Wajib izin owner:
   ubah atau hapus perilaku di `FEATURES.md`, library baru, palette, rilis. Maksimal satu PR agent
   terbuka per area.
8. **Bug yang lolos ke user** wajib menghasilkan: test regresi, entri `FEATURES.md` yang
   dipertajam, dan satu aturan baru di skill yang relevan (retro).

## 6. Urutan kerja

Setiap fase satu PR ke `main`, dari `main` terbaru (bukan dari `ui-v2` atau
`feat/audio-mixer-layout`).

1. **Gerbang dasar**: `ci.yml`, perbaikan `site.yml`, 8 error lint, template PR,
   `docs/superpowers/plans/README.md`. CI harus hijau di `main` apa adanya. Suite e2e yang sudah
   merah di `main` diperbaiki di fase ini bila kecil; bila tidak, dikeluarkan sementara dengan baris
   `BLOCKED` dan dilaporkan ke owner, bukan disembunyikan.
2. **Inventory**: `FEATURES.md` dari `PRODUCT.md` + `scripts/check-features.mjs` + test-nya + masuk
   CI. Fitur yang belum punya test: tambah check e2e. Kontrol show (transport bar, tally, Freeze,
   Black, KV, Next/Prev, clicker, Off air, tombol simpan settings) diprioritaskan.
3. **Dokumen dan skill**: `AGENTS.md`, `CLAUDE.md` satu baris, `PRODUCT.md` dipangkas,
   `plans/README.md`, skill `bridgecast-workflow` dan `bridgecast-ui`.
4. **Pengaman user-level** (5.10): console guard, journey, visual regression, CI Windows, soak
   malam, lalu loop self-improve. Dimulai setelah fase 2 merge (butuh `FEATURES.md`).
5. **Lanjut migrasi** (di luar dokumen ini), sebaiknya setelah visual regression ada: `ui-v2` di-rebase ke `main`, lalu `FEATURES.md` dipakai
   sebagai daftar cek fitur yang hilang. Itu brainstorming dan rencana tersendiri.

## 7. Migrasi Untitled UI ditahan

Diputuskan owner 2026-12-08: migrasi di `ui-v2` ditahan sampai fase 1-3 selesai di `main`.

## 8. Langkah manual owner

- Aktifkan branch protection `main` dengan status `check` wajib (GitHub Settings > Branches).
- Menyetujui entri yang mengubah atau menghapus fitur.

## 9. Yang diserahkan ke builder

- Nama file dan struktur internal script cek, selama aturan 5.2 terpenuhi.
- Isi check e2e baru dan di suite mana ditempatkan.
- Apakah e2e dibagi ke beberapa langkah CI demi waktu, selama semuanya wajib lolos.
- Kalimat isi skill, selama poin di 5.6 dan 5.7 ada.

## 10. Keputusan yang saya ambil (Architect), bukan dari owner

- Nama dan lokasi `FEATURES.md` di root, format entrinya, dan status `windows-only`.
- CI di `ubuntu-latest` dengan Node 22, satu job.
- 8 error lint diperbaiki, bukan di-baseline.
- `site.yml`: hapus trigger `release`.
- `AGENTS.md` jadi panduan utama dan `CLAUDE.md` mengimpornya.
- Skill disimpan di `.claude/skills/` di dalam repo.
- Fase 1 ikut membuat `plans/README.md` (dipindah dari fase 3) supaya suite `BLOCKED` punya tempat.
- Satu entri inventory per fitur, bukan per kalimat; cakupan `PRODUCT.md` dicek manual.
- Rujukan e2e = substring literal; check dinamis yang dirujuk diberi awalan literal.
- E2E tanpa retry, job 30 menit, CI juga jalan di push ke `main`.
- Aturan commit dan identitas di `CLAUDE.md` dibawa apa adanya ke `AGENTS.md`.

## 11. Library UI target (diputuskan owner 2026-12-08)

Skill `bridgecast-ui` dan checklist "UI component source" di template PR menargetkan **Untitled UI
di atas `react-aria-components`** (arah migrasi `ui-v2`). Sampai migrasi masuk `main`, skill
menyebut bahwa `main` masih memakai Base UI di `components/ui`: perubahan di `main` me-reuse
komponen `ui` yang ada dan tidak menambah komponen Base UI baru tanpa persetujuan owner.
`react-aria-components` dan `@fontsource-variable/inter` masuk `main` bersama migrasi, bukan lewat
workflow ini.
