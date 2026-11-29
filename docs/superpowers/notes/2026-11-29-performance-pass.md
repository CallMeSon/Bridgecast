# Performance pass: hasil (2026-11-29)

Rencana: `plans/2026-11-29-performance-pass.md`. Semua diukur di Windows 11 (12 thread) dengan
FakeEngine dan sender OMT/NDI palsu. PowerPoint asli, WebView2, dan encoder OMT/NDI asli **belum
diukur**; cek lapangannya ada di `docs/test-checklist.md` ("Performance pass").

"% core" = persen satu core.

## Sebelum / sesudah per task

| Task | Commit | Sebelum | Sesudah |
| --- | --- | --- | --- |
| 1 Leak `<video>` per take | `6f5db6c` | per 100 take, per jendela: +14900 node, +2400 listener | 0. Diulang hari ini: operator 883 → 883 node, 404 → 404 listener; kedua output 325 → 325 |
| 2 Biaya satu perubahan Program | `c2d1dc3` | `deck.json` dibaca sekitar 5x per perubahan, operator render dua kali (audit; angka persis tidak disimpan) | 0 baca; 20 aksi zoom = 20 render App; library/strip/next tidak render ulang saat zoom |
| Frame clock OMT/NDI di Windows | `dd4eea7` | target 30 fps, terkirim 21,4 | 30,0 |
| 3 Pipeline output saat diam | `455577c` | angka CPU persis tidak disimpan | diukur hari ini (di bawah): total 4,69% core tanpa receiver, 5,31% dengan 1 receiver (angka ini juga memuat Task 5) |
| 4 Main thread macet saat show | `f095264` | lag main 7,6 s saat import file 1,2 GB | 25 ms (angka worker; `test:e2e:import-lag` tidak diulang hari ini) |
| Frame hitam di network setelah ganti Canvas | `e9c29ca` | OMT/NDI tetap hitam sampai slide berikutnya; sudah ada sejak v0.2.4 (resize jendela offscreen Chromium membuang gambar canvas) | jendela menggambar ulang canvas setelah resize |
| 5 Kerja renderer saat diam | `2aee95b` | slide statis, OMT/NDI on tanpa receiver, 120 s: operator 2,19, HDMI 1,80, GPU 0,65, total 11,42 | 0,09 / 0,25 / 0,13 / 7,68. Hari ini: 0,07 / 0,05 / 0,06 / 4,69 |
| 6 Item kecil | `4a0e3cc` | tidak ada angka | import PDF bertahap, tile KV 320 px, tap OMT berhenti. O7 tidak dikerjakan |

## Gate (2026-11-29, sesudah merge `CallMeSon/vitest-windows`)

| Gate | Hasil |
| --- | --- |
| `npm run typecheck` | lulus |
| `npm test` | lulus: 1775 lulus, 8 skip |
| `npm run lint` | 2 error lama (tidak ada yang baru); ribuan warning CRLF |
| e2e smoke | lulus (287 cek) |
| e2e media | lulus (50) |
| e2e network | lulus (62) |
| e2e web | lulus (107) |
| e2e soak (pendek) | lulus (13) |
| e2e settings | lulus (33) |
| e2e clicker | lulus (23) |

Tidak dijalankan: `layout` (11 kegagalan lama, dikerjakan terpisah), `native`, `web-bridge`,
`update`, `tour`, `new-event`, `import-lag`.

## Soak 15 menit + idle

```
PPT_NET_FAKE_RECEIVERS=<0|1> SOAK_IDLE=120 SOAK_MINUTES=15 SOAK_PROFILE=<dir> node e2e/soak.mjs
```

Sekitar 980 take per run. Tidak ada page error.

### Idle, slide statis, OMT + NDI on (120 s, % core)

| Proses | 0 receiver, sebelum soak | sesudah | 1 receiver, sebelum soak | sesudah |
| --- | --- | --- | --- | --- |
| Main (Browser) | 1,89 | 1,79 | 2,49 | **8,73** |
| Operator | 0,07 | 0,02 | 0,11 | 0,02 |
| HDMI | 0,05 | 0,02 | 0,08 | 0,02 |
| Offscreen | 2,52 | 2,38 | 2,45 | 2,10 |
| GPU | 0,06 | 0,06 | 0,08 | 0,06 |
| Total | 4,69 | 4,33 | 5,31 | 10,96 |

Memori main (private): 114 → 128 MB (0 receiver), 120 → 226 MB (1 receiver). Heap isolate main
(tanpa GC paksa): 11 → 11 MB dan 11 → 43 MB. Timer/handle main sama sebelum dan sesudah
(2 Timeout, 2 PipeWrap, 1 MessagePort).

### Selama soak (rata-rata % core)

| Proses | 0 receiver | 1 receiver |
| --- | --- | --- |
| Main | 21,3 (tidak naik) | 25,2 (naik 23 → 28) |
| Operator | 33,2 | 31,2 |
| HDMI | 14,4 | 13,6 |
| Offscreen | 15,5 | 14,6 |
| GPU | 39,6 | 37,6 |

Memori main selama soak naik turun, puncak 2338 MB (0 receiver) dan 917 MB (1 receiver), lalu turun
lagi. GPU 600-760 MB, datar.

### DOM dan listener (sesudah GC)

| Jendela | node awal → akhir | listener awal → akhir |
| --- | --- | --- |
| Operator | 719 → 872 | 412 → 412 |
| HDMI | 181 → 330 | 154 → 154 |
| Offscreen | 181 → 330 | 156 → 156 |

Tidak ada leak DOM/listener (selisih ~150 node = elemen video yang dipakai ulang).

## Belum selesai

### 1. CPU main naik sesudah soak: tereproduksi, penyebab belum terbukti

- Hanya terjadi saat ada receiver: 2,49 → 8,73% core. Tanpa receiver tetap 1,8-1,9%.
- Profil CPU main thread (30 s, sesudah soak): `(program)` (kode native) naik 0,58 → 4,24%,
  GC 0,12%, tidak ada fungsi JS yang menonjol. Profil ini tidak mencakup worker thread sender.
- Dugaan utama, **belum dibuktikan**: artefak test. `FakeSenderBinding.frames`
  (`src/main/net/fake-binding.ts`) menyimpan satu entri untuk setiap frame terkirim, tanpa batas,
  di worker thread dalam proses main (30 fps x 2 sender x 15 menit = sekitar 54 ribu entri).
  Itu cocok dengan "hanya saat ada receiver", tapi belum menjelaskan sendiri kenaikan `(program)`
  di main thread dan heap isolate main.
- Uji A/B (matikan log frame itu, run yang sama) dihentikan sekitar 30 s sesudah soak mulai karena
  memori mesin hampir habis. Tidak ada hasil, tidak ada kode produksi yang diubah.
- Lanjutan: ulangi A/B saat mesin lega. Kalau drift hilang, batasi `frames` di fake. Kalau tetap
  ada, profil worker thread sender dan jalur paint → worker di main, dan ukur dengan receiver
  OMT/NDI asli.

### 2. Memori renderer naik terus selama soak

Operator 87 → 235 MB (216 sesudah GC), HDMI 65 → 128 (116), offscreen 76 → 135 (121) dalam
15 menit; sama dengan 0 maupun 1 receiver, naik lurus tanpa mendatar (kira-kira 0,05-0,15 MB per
take). Node dan listener datar, jadi bukan leak DOM seperti Task 1. Penyebab belum dicari. Untuk
show panjang dengan banyak take video, ini perlu diukur lebih lama (1 jam) dan dengan heap snapshot.

### 3. Lainnya

- Deck web, engine asli, dan encoder OMT/NDI asli belum diukur.
- Offscreen masih ~2,5% core pada slide statis, juga tanpa receiver.
- O7 (throttle halaman web off air) tidak dikerjakan.
