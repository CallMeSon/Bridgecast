# Antrean worker 2026-11-29 (dijalankan satu per satu)

User minta worker dikurangi karena PC berat: **jalankan satu worker sekaligus**, jangan dua Electron e2e/soak bersamaan. Brief lengkap ada di folder `2026-11-29-worker-queue/`. Orca run: `run_5df9e45137c8`.

## Selesai

- **Soak: CPU main + memori renderer** (`332d08c`): dua-duanya artefak test, bukan bug produksi. CPU main: array frame fake tanpa batas di-clone ke main tiap 500 ms saat `PPT_OUTPUT_DUMP` (sesudah fix: 8.73% ke 1.65% satu core, main 226 ke 123 MB). Memori renderer: domain Network DevTools milik Playwright menyimpan body response (tanpa Playwright operator datar 83 ke 99 MB dalam 5 menit). Belum diukur: lebih dari 5 menit tanpa Playwright, jendela HDMI.

## Sedang jalan

- Antrean 2, perbaikan layout: `ctx_18991b95ebce` (sonnet medium). User setuju hero compact dan canvas size di tooltip (< 1280px); DESIGN.md ikut diperbarui.

## Selesai (lanjutan)

- Antrean 1, Audio Mixer: fix wave selesai, dev di-merge ke `feat/audio-mixer-layout` sebagai `8f8d5c9` (volume deck 0-400 dengan limiter menggantikan 0-200 di dev). Gate hijau kecuali layout 11 fail (sama dengan dev, diperbaiki di antrean 2). Laporan: `C:\ppt-share\.superpowers\sdd\2026-11-28-audio-mixer\finish-report.md`. Belum di-merge ke dev.

## Antrean (urut)

1. **Audio Mixer selesai** (`1-audio-mixer.md`): branch `feat/audio-mixer-layout` di `C:\ppt-share`. Cek fix wave `35b984a` (item 1: gear strip tidak boleh mengubah Program), re-review `9bd6344..HEAD`, merge dev ke branch itu, semua gate. Worker `ctx_dc246ca11baf` di-stop sebelum ada hasil.
2. **Perbaikan layout header** (`2-layout-review-46fbe05.md`): branch `CallMeSon/layout-fixes`, commit `46fbe05`, verdict review "merge after fixes". Perbaiki: `.hero.compact` sisa 4px di atas search (`app.css:4117`, tambah `margin-bottom: 0`), cap `.otab` 260px dibuang/dinaikkan, tab terpilih terpotong di 1280px setelah resize (scroll-into-view juga saat resize), brand mark tanpa nama aksesibel < 1280px. **Jangan edit DESIGN.md** sebelum user setuju hero compact dan ukuran canvas yang hanya di tooltip (< 1280px). Worker Antigravity berhenti: kuota habis sampai sekitar 2026-12-06; pakai Claude sonnet medium.
3. **Dock (layout dockable)**: spec `docs/superpowers/specs/2026-11-28-dockable-layout-design.md` di `C:\ppt-share` sudah diperbarui (belum di-commit, tunggu user cek): preset Default/Audio/Compact, simpan layout sendiri, tombol Pop out / Dock back / Close yang selalu terlihat di header panel. Plan `docs/superpowers/plans/2026-11-28-dockable-layout.md` perlu diperbarui untuk itu, lalu dijalankan sesudah mixer selesai.
4. **Riset RAM web deck** (`3-web-deck-ram.md`): banyak web deck terasa berat. `native/web-bridge/Bridge.cs:221` sudah satu browser process per profile; dugaan RAM dari renderer per halaman. Ukur 1 sampai 4 deck, nilai `MemoryUsageTargetLevel`, `TrySuspendAsync`, batas renderer, buka halaman hanya saat perlu. Riset saja, tanpa ubah kode. Worker `ctx_651a3a644b48` di-stop sebelum ada hasil.

## Sesudah semua hijau

User memilih rilis menunggu mixer dan dock selesai. Lalu: merge semua ke `CallMeSon/dev`, gate ulang, push, CHANGELOG + versi, `npm run release:win` di PC ini, `npm run release:linux` di mesin Linux, `node scripts/release.mjs --check X.Y.Z` harus lolos sebelum diumumkan. Linux 0.2.4 juga masih belum ada.
