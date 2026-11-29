# Kontrol suara live: volume deck di transport, boost, device Monitor

Tanggal: 2026-11-27. Status: draft, menunggu persetujuan user.

## Tujuan dan alasan

Saat live, operator perlu cepat **mute video yang sedang tayang** atau **mengubah tingkat suaranya** tanpa membuka menu. Hari ini:

- Tombol mute di transport bar mematikan *semua* suara output (flag `audio.muted`), bukan deck yang tayang saja.
- Volume per deck (0–100) hanya ada di deck menu > "Sound…" (`DeckSound.tsx`): beberapa klik, tidak bisa sambil melihat Program.
- Video yang direkam terlalu pelan tidak bisa dikeraskan: volume mentok 100%.
- Monitor (operator dengar di headphone) memakai device yang sama dengan output HDMI, jadi operator tidak bisa dengar di headphone sementara venue dengar di speaker HDMI.

Semua harus jalan di Windows dan Linux.

## Goals

1. **Volume deck live di transport bar.** Slider kecil + tombol mute di transport bar yang selalu mengatur deck yang sedang tayang (`state.shown`), disimpan ke deck itu (sama seperti "Sound…"), jadi saat video itu diputar lagi levelnya sudah benar. (Pilihan user: opsi A.)
2. **Boost volume deck sampai 200%** (+6 dB) untuk video yang pelan. Master tetap 0–100.
3. **Device Monitor terpisah**: Monitor bisa memutar suara di device lain (headphone operator) daripada output HDMI.
4. **Linux**: semua di atas jalan di Linux (PulseAudio/PipeWire lewat Chromium), dengan label yang tidak menyebut Windows.

## Non-goals

- Boost pada master volume. Master tetap 0–100 sebagai batas aman.
- Limiter/kompresor anti-clipping. Boost di atas 100% bisa pecah pada bagian keras; UI memberi tahu. (Bisa ditambah nanti dengan `DynamicsCompressorNode` kalau di lapangan jadi masalah.)
- Volume Monitor terpisah (headphone mengikuti level output). User tidak meminta.
- Shortcut keyboard baru untuk volume.
- Device per output untuk OMT/NDI (suara jaringan tidak punya device).

## Anti-goals (gagal walau "jalan")

- Panah ←/→ atau Space saat fokus di slider memindah slide (atau sebaliknya slide berpindah saat operator mengatur volume). Slider transport harus menelan tombol-tombolnya.
- Mengubah volume di transport memutar ulang video live, atau membuat suara loncat/klik (harus lewat `setTargetAtTime` seperti sekarang).
- Mengubah volume deck yang *dipilih* operator padahal yang tayang deck lain.
- Dua window memutar suara di PC ini selain kasus Monitor yang memang disengaja (aturan "exactly one window plays sound" tetap).
- Fallback (`element.volume`) melempar error karena nilai > 1.

## Constraints

- Gain akhir = `deck.volume/100 × master/100`, 0 kalau salah satu mute (`effectiveGain`, `src/shared/audio-levels.ts`). Formula tidak berubah; hanya batas deck naik ke 200.
- `OutputAudio.setGain` sekarang meng-clamp ke `[0, 1]` (`src/renderer/src/output-audio.ts:350`); harus jadi `[0, 2]`. `elementVolume()` (fallback) harus tetap ≤ 1: fallback tidak bisa boost, dan `HTMLMediaElement.volume > 1` melempar `IndexSizeError`.
- Fallback volume PowerPoint (`fallbackVolume`, `audio-pipe.ts:238` → `engine.setVolume`, clamp 0..1 di `powerpoint-engine.ts:299`) tidak bisa boost: deck native tanpa PCM pipe mentok 100%. Diterima; clamp ke 1 di jalur itu tetap, tanpa UI khusus. (Keputusan desainer.)
- Tap OMT/NDI dan sound PowerPoint (PCM pipe) / LibreOffice (`pptshare_lo`) / web page semuanya lewat `GainNode` yang sama, jadi boost dan mute deck berlaku di HDMI, jaringan dan monitor sekaligus.
- Kompatibilitas data: build lama (`sanitizeVolume` clamp 100) akan memotong volume deck > 100 jadi 100 saat menyimpan. Catat di `PRODUCT.md` seperti catatan 2026-10-27.
- UI ikut `DESIGN.md` / `PRODUCT.md` dan komponen yang ada (`VolumeSlider`, `.tbtn`, `AudioDevicePicker`); task UI memuat skill `impeccable`. Palet gelap tidak disentuh.
- Test: Vitest node env, tanpa jsdom; logika yang perlu dites dipisah ke modul `.ts` biasa.

## Approaches (dipertimbangkan untuk kontrol di bar utama)

- **A. Deck yang sedang live (dipilih user).** Slider + mute di transport selalu menarget `state.shown`, disimpan per deck. Kelebihan: perbaikan satu video tersimpan untuk pemutaran berikutnya; mute video tanpa mematikan semua suara. Kekurangan: target berpindah tiap ganti deck, jadi nama/target harus terlihat.
- **B. Master.** Selalu mengatur semua. Ditolak: memperbaiki satu video ikut mengubah yang lain, dan master sudah ada di popover Sound.
- **C. Keduanya.** Ditolak: bar utama terlalu padat; master tetap di popover.

Boost: di **volume deck** (usulan, diterima user), bukan master, karena pelan biasanya masalah satu file.

Device Monitor: satu cara yang masuk akal — field baru `monitorDeviceId` di `AudioSettings`, dipakai hanya oleh window operator saat Monitor nyala. Alternatif (device per window generik untuk HDMI/OMT/operator) ditolak: OMT tidak punya device, dan HDMI sudah `deviceId`.

## Desain

### 1. Batas volume deck 0–200

- `src/shared/audio-levels.ts`: `sanitizeVolume(raw, fallback = 100, max = 100)`; tambah `DECK_VOLUME_MAX = 200`. `sanitizeDeckAudio` memakai `max = DECK_VOLUME_MAX`. Master (`settings.ts`) tetap `max = 100`.
- `effectiveGain` tidak berubah (hasil bisa sampai 2).
- `OutputAudio`: konstanta `MAX_GAIN = 2`; `setGain` clamp `[0, MAX_GAIN]`; `elementVolume()` = `plan.local ? Math.min(1, gain) : 0`.
- `VolumeSlider` dapat prop `max` (default 100). Di atas 100 bagian track diberi tanda batas 100% (marker kecil di posisi 100) supaya operator tahu sedang boost. `aria-valuetext` tetap `"N%"`.
- `DeckSound` (deck menu > Sound…) dan kontrol transport memakai `max={200}`, dengan hint sekali saat > 100: "Above 100% boosts the sound and can distort loud parts."
- `model.ts:495` ("Deck sound: N%") dan `DeckSoundMark` di Library jalan apa adanya untuk nilai > 100.

### 2. Kontrol suara deck live di transport bar

Tata letak ujung kanan transport (sekarang: meter, Monitor, Mute output):

```
… Black B │ ▁▃▅ meter │ 🔈 [━━━━━●━━━] 140 │ 🎧 │ 🔊
                         ^ deck live: mute + slider + angka
```

- Komponen baru `LiveDeckSound` (di `components/`), ditaruh antara `AudioMeter` dan tombol Monitor. Isi: tombol mute deck (ikon speaker kecil, `aria-pressed`, label "Mute this deck on air"), slider kompak 0–200 + angka (varian kompak dari `VolumeSlider`, label tersembunyi secara visual tapi ada untuk screen reader: "Volume of the deck on air"), `title` menyebut nama deck ("Sound of <deck name> (on air)").
- Target: deck di `state.shown` (yang tayang), **bukan** deck yang dipilih operator. Saat Freeze, `shown` = yang di output; tetap itu yang diatur. Tidak ada yang tayang (atau Black/KV tanpa deck shown, atau `program.airEvent` null): kontrol disabled, title "No deck on air".
- Kontrol aktif untuk semua jenis deck yang tayang (gambar, PDF, video, native, web), sama seperti "Sound…" yang ada di setiap deck. (Keputusan desainer.)
- Mute deck **tersimpan** ke deck (`deck.audio.muted`), sama seperti "Sound…": deck itu tetap bisu di pemutaran berikutnya dan setelah restart. (Keputusan user.) Karena itu tanda mute deck harus jelas: ikon mute aktif di transport saat deck itu tayang, dan `DeckSoundMark` di Library sudah menandai deck yang di-mute.
- Tombol mute output (paling kanan) tetap mute *semua*; tooltip-nya tetap. Mute deck dibedakan lewat label/tooltip dan posisi (menempel ke slider).
- Simpan: lewat `setDeckAudio` yang ada (`App.tsx:892` → `Invoke.decksSetAudio` → `library.setDeckAudio`), dengan pola debounce `useDebouncedSave` 150 ms seperti `DeckSound`, dan flush saat deck shown berganti (perubahan tidak boleh tersimpan ke deck berikutnya). `setDeckAudio` di `App.tsx` sekarang memakai `eventRef.current` (tab yang dibuka); ia dapat parameter `eventId` opsional, dan transport mengirim `program.airEvent` (bisa beda dengan tab yang sedang dibuka). Reload deck setelah error hanya untuk tab yang dibuka bila event-nya sama. (Keputusan desainer.)
- Preview instan: slider lokal mengikuti input, output mengikuti setelah save (`applyDeckLevels`) seperti `DeckSound` sekarang. Kalau deck yang sama terbuka di popover "Sound…", keduanya membaca nilai tersimpan yang sama (tidak perlu sinkron live di luar itu).
- Keyboard: slider dan tombolnya dibungkus container `role="group"` + `data-no-shortcuts` (handler shortcut di `model.ts:174` / `OutputMenu.tsx:75` hanya mengecualikan container seperti itu; cek ulang), jadi panah/PageUp/PageDown/Space tidak memicu shortcut transport saat fokus di situ. Esc mengembalikan fokus seperti biasa.
- Lebar transport sempit: kontrol tetap ada; slider boleh menyusut (min ~80 px), angka tetap terlihat.

### 3. Device Monitor terpisah

- `AudioSettings.monitorDeviceId: string | null` (null = "Same as output device"). `DEFAULT_AUDIO.monitorDeviceId = null`; `sanitizeAudio` / `mergeAudio` memperlakukan seperti `deviceId` (string kosong atau terlalu panjang → null).
- Fungsi murni baru (mis. `monitorSinkId(audio, plan)` di `audio.ts`): kalau window operator memutar karena **auto** (tidak ada output window yang memutar), ia *adalah* output → pakai `deviceId`. Kalau karena **Monitor** → `monitorDeviceId ?? deviceId`. `use-monitor-sound.ts` memakai fungsi ini menggantikan `pickSink(audio?.deviceId …)`. Auto dan Monitor sama-sama true → auto menang (`deviceId`). Ganti device saat main lewat `setSink` yang ada; tidak ada penanganan tambahan. `OutputView.tsx:219` (HDMI) tetap `deviceId`.
- UI: picker kedua "Monitor device" di Settings > Sound dan di popover Sound (`AudioSection`), di bawah "Audio device". `AudioDevicePicker` dapat prop `label`, `defaultLabel` dan teks hint/missing, dipakai ulang. Opsi pertama "Same as output device". Hint: "Where Monitor (headphones button) plays. The audience never hears this device."
- Device tersimpan tidak terpasang → jatuh ke device output, peringatan seperti picker yang ada.

### 4. Linux

- Label default: "Default (Windows)" → "Default (system)" di Linux (dan macOS); teks missing "…plays on the Windows default device" ikut. Renderer harus tahu platform: pakai jalur yang sudah ada kalau ada (Settings/Library sudah membedakan Linux), kalau tidak tambah lewat preload sesuai kontrak `ipc.ts`.
- `audioOutputs()` membuang entri virtual `default`/`communications` (Windows). Di Linux, sink privat LibreOffice `pptshare_lo` bisa muncul sebagai `audiooutput`; buang juga entri yang labelnya mengandung `pptshare_lo`, supaya operator tidak bisa memilihnya sebagai output/Monitor (umpan balik / tidak terdengar).
- `setSinkId` di Chromium Linux berfungsi dengan PulseAudio/PipeWire; tidak ada kode khusus. Label device bisa kosong tanpa izin media → fallback "Audio device N" sudah ada.
- Suara LibreOffice (capture `pptshare_lo`) sudah lewat `GainNode` yang sama, jadi boost/mute deck berlaku.

## Test

- Unit (Vitest): `sanitizeVolume` dengan `max`; `sanitizeDeckAudio` menerima 150, memotong 250 → 200; master tetap ≤ 100; `effectiveGain` > 1; `OutputAudio.setGain(1.5)` → gain node 1.5, fallback element volume 1; `mergeAudio`/`sanitizeAudio` untuk `monitorDeviceId`; `monitorSinkId` untuk auto vs Monitor vs device hilang; `audioOutputs` membuang `pptshare_lo`; logika target transport (shown deck, disabled tanpa shown) diekstrak ke `.ts` dan dites.
- E2E: perluas suite yang relevan (`test:e2e:settings` untuk Monitor device; `smoke`/`layout` untuk kontrol transport: mengubah slider mengubah `deck.audio` deck yang tayang, panah saat fokus di slider tidak memindah slide). Linux headless lewat `xvfb-run`.
- `docs/test-checklist.md`: tambah cek lapangan Windows dan Linux (boost terdengar, tidak clipping parah di 150%, Monitor ke headphone sementara HDMI ke speaker, device dicabut).

## Dokumen

- `PRODUCT.md`: perbarui bullet "Deck and master volume" (deck 0–200, transport control) dan "Sound" (Monitor device), plus catatan kompatibilitas build lama.

## Diserahkan ke builder

- Bentuk visual persis slider kompak dan marker 100% (ikut `DESIGN.md`, komponen yang ada).
- Nama komponen/fungsi baru, letak file test.
- Cara renderer tahu platform (pakai yang sudah ada).
