# Tombol clicker eksklusif (Windows)

Keputusan user 2026-11-29: opsi A. Direview 2026-11-29; jawaban user ada di bagian akhir.

## Latar belakang
`globalShortcut` (RegisterHotKey) tidak cukup: sebagian aplikasi tetap menerima panah atau
PageUp/PageDown, sehingga clicker tidak menggeser slide saat aplikasi lain (mis. Word) di depan.
Spike `docs/superpowers/notes/clicker-device-spike.md` (commit `bb5ed72` di `CallMeSon/dev`)
membuktikan Windows tidak bisa menangkap per device: Raw Input datang setelah hook
`WH_KEYBOARD_LL` memutuskan. Hook itu sendiri cepat (median 3 us) dan bisa menelan tombol.

## Tujuan
- Windows: selama fitur clicker aktif, ada deck on air, dan tidak ada jendela Bridgecast yang
  fokus, tombol yang dikonfigurasi hanya milik Bridgecast; aplikasi lain tidak menerimanya.
- Daftar tombol bisa diatur, karena clicker berbeda-beda.
- Operator melihat di jendela operator bahwa tombol sedang diambil, dan bisa mematikannya cepat.
- Kalau helper tidak ada atau gagal, jalur `globalShortcut` yang sekarang tetap jalan, dan
  Settings mengatakannya.

## Bukan tujuan
- Membedakan clicker dari keyboard (tidak mungkin tanpa driver).
- Menangkap tombol saat aplikasi elevated (Administrator) di depan.
- Hotkey global untuk menyalakan/mematikan fitur.
- Tombol di luar daftar (Space, Enter, volume), kombinasi dengan modifier, "tekan tombol clicker
  untuk mempelajari".
- macOS. Linux per device (fase 2, di bawah).

## Anti-tujuan (gagal walaupun "jalan")
- Mengetik di kolom teks Bridgecast terganggu.
- Keyboard seluruh PC terasa lambat, atau tombol tersangkut (aplikasi menerima key-down tanpa
  key-up, atau sebaliknya).
- Tombol tetap ditelan setelah Bridgecast ditutup, crash, atau fitur dimatikan.
- Operator tidak tahu kenapa panah di Word mati.
- Helper mencatat atau mengirim tombol di luar daftar (jadi keylogger).

## Batasan
- Tombol keyboard dengan nama yang sama ikut diambil. Sudah diterima user.
- Tombol injected (`LLKHF_INJECTED`) diperlakukan sama dengan tombol fisik, termasuk dari
  software vendor clicker, on-screen keyboard, remote desktop, dan AutoHotkey. Pengecualian hanya
  injeksi dengan `dwExtraInfo == 0x42434B31` ("BCK1"), tanda milik Bridgecast.
- Anti-loop: `key-bridge` tidak pernah menyuntikkan tombol, dan Bridgecast saat ini tidak memakai
  `SendInput` sama sekali (halaman web diberi input lewat CDP/`sendInputEvent`, yang tidak lewat
  antrean input OS). Jadi tidak ada putaran. Kode Bridgecast yang kelak memakai `SendInput` wajib
  memasang tanda itu. Software lain yang menyuntikkan ulang tombol yang sama akan ditelan sekali,
  tidak diteruskan, sehingga tidak berputar.
- Hook proses non-elevated tidak melihat tombol saat aplikasi elevated fokus. Didokumentasikan;
  Bridgecast tidak meminta elevasi.
- Layar kunci dan UAC secure desktop di luar jangkauan.

## Pendekatan
**Tempat hook:**
1. **Dipilih: helper kecil baru `native/key-bridge` (`key-bridge.exe`, C# net48).** Umurnya
   sendiri: hidup selama jendela operator terbuka dan fitur aktif, dengan atau tanpa deck. Satu
   thread hook yang tidak pernah blocking.
2. Ditolak: di `ppt-bridge`. Hanya hidup kalau ada deck native, dibunuh dan di-restart saat
   PowerPoint hang, dan thread utamanya menunggu COM; hook di sana akan dicopot Windows.
3. Ditolak: di `web-bridge`. Hanya hidup dengan WebView2 dan web deck, dan juga dibunuh saat
   hang.
4. Ditolak: `SetWindowsHookEx` lewat koffi di proses main Electron. Tanpa exe baru, tetapi setiap
   ketukan di PC menunggu main process; satu operasi lambat (import, tulis file) membuat seluruh
   keyboard tersendat.

**Heartbeat:** spike memakai Raw Input untuk mendeteksi hook yang dicopot. Dipilih yang lebih
sederhana: helper **memasang ulang hook setiap 5 detik** (pasang baru, lalu lepas lama, pada
thread yang sama sehingga tidak ada celah). Tidak perlu Raw Input, dan helper tidak perlu
menerima semua ketukan lewat jalur kedua. Harga: kalau Windows mencopot hook, paling lama 5 detik
tombol lolos ke aplikasi lain.

## Desain

### Tombol dan pengaturan
Setting baru `clickerKeys`: daftar nama tombol yang diambil. Aksi tiap nama tetap:

| Nama | Label | VK | Accelerator | Aksi | Default |
| --- | --- | --- | --- | --- | --- |
| `pagedown` | PageDown | 0x22 | `PageDown` | Next | aktif |
| `right` | Right | 0x27 | `Right` | Next | aktif |
| `down` | Down | 0x28 | `Down` | Next | aktif |
| `pageup` | PageUp | 0x21 | `PageUp` | Prev | aktif |
| `left` | Left | 0x25 | `Left` | Prev | aktif |
| `up` | Up | 0x26 | `Up` | Prev | aktif |
| `b` | B | 0x42 | `B` | Black | mati |
| `period` | . | 0xBE | `.` | Black | mati |
| `f5` | F5 | 0x74 | `F5` | Black | mati |
| `escape` | Esc | 0x1B | `Escape` | Black | mati |

Tombol yang mati tidak diambil sama sekali ("nothing"). Nilai tidak valid: default. Daftar
kosong sah: tidak ada yang diambil. Daftar ini hanya mengatur tombol **di latar belakang**;
jendela Bridgecast yang fokus memakai `keyToAction` seperti sekarang. Daftar yang sama dipakai
jalur `globalShortcut` (Linux, macOS, fallback).

**Perubahan perilaku:** Down dan Up kini ikut diambil secara default.

### Helper `key-bridge`
Protokol JSON lines yang sama dengan helper lain (`BridgeClient`).

- `{cmd:"set", keys:[vk,...]}`: daftar yang diambil sekarang. Kosong = semua diteruskan.
- `{cmd:"ping"}`: dijawab **oleh thread hook**, jadi loop yang macet terdeteksi.
- Event `{event:"key", vk}`: satu per tekanan fisik; auto-repeat tidak dikirim.
- Argumen `--parent <pid>`: helper **tidak pernah** menelan tombol saat jendela foreground milik
  pid itu. Pagar kedua di samping gerbang fokus di main (menutup jeda fokus ke pesan `set`).
- stdin tertutup: helper keluar; Windows melepas hook bersama prosesnya.

Keputusan per event, dalam urutan ini:
1. Injected bertanda Bridgecast: teruskan. Injected lain: lanjut seperti tombol fisik.
2. Key-up: telan hanya kalau key-down-nya ditelan (juga setelah `set` kosong), jadi tidak ada
   aplikasi menerima separuh tombol.
3. Auto-repeat: ikuti keputusan key-down-nya, tanpa event. Key-down yang datang lebih dari 2 detik
   setelah key-down sebelumnya dianggap tekanan baru (key-up bisa hilang di secure desktop).
4. Ctrl, Alt, Shift, atau Win sedang ditahan: teruskan (Alt+Left, Win+panah, Ctrl+PageDown tetap
   milik sistem dan aplikasi).
5. Tombol ada di daftar dan foreground bukan Bridgecast: telan, kirim event.
6. Selain itu: teruskan.

Hook tidak melakukan I/O: event diantrekan ke thread penulis. Helper tidak pernah menulis atau
mencatat tombol di luar daftar.

### Main process
- `KeyHookSupervisor`: menjalankan helper saat fitur aktif dan jendela operator terbuka,
  ping tiap 1000 ms (batas 3000 ms), restart saat keluar atau hang, menyerah setelah 3 restart.
  Mati setelah menyerah sampai fitur dimatikan lalu dinyalakan, atau aplikasi dibuka ulang.
- `GlobalClicker` tetap satu-satunya pemilik keputusan: kalau hook siap, shortcut dilepas dan hook
  diberi daftar (on air dan di latar) atau daftar kosong (ada jendela fokus, atau off air).
  "On air" berarti `ProgramState.shown !== null`: STANDBY, termasuk KV tanpa deck, bukan on air.
  Gerbang yang sama berlaku untuk jalur `globalShortcut`. Helper tetap hidup saat off air. Kalau tidak siap (start,
  restart, gagal, bukan Windows), jalur `globalShortcut` yang sekarang.
- Event tombol di-dispatch lewat `AppState.dispatch`, sama seperti sekarang; event yang datang
  setelah jendela Bridgecast fokus diabaikan.
- Status untuk renderer: `onAir`, `mode: 'exclusive' | 'shortcut'` dan `problem: string | null`.

### UI (mode Operate; ikuti DESIGN.md, token dan komponen yang ada)
**Chip clicker di header**, sebelum chip output. Selalu ada di console dan Home. Bentuk
`output-chip`, ikon keyboard Phosphor 16px:

| Keadaan | Teks | Tampilan |
| --- | --- | --- |
| Aktif, on air, jendela Bridgecast fokus | `Clicker` | chip biasa |
| Aktif, off air | `Keys free` | chip biasa, ink 3 |
| Sedang diambil (di latar) | `Keys taken` | soft accent fill, border accent, ink accent |
| Mati | `Clicker off` | ink 3, ikon bergaris coret / slash |

Satu klik = nyala/mati (`aria-pressed`). `title`: aktif = `Clicker keys work in other apps. Click
to turn off.`; off air = `Nothing is on air, so clicker keys go to other apps. Click to turn the
clicker off.`; mati = `Clicker works only while Bridgecast is focused. Click to turn on.`
Klik mouse tidak meninggalkan fokus pada chip (Space berikutnya tetap Next). Teks keadaan `Clicker`
jadi ikon saja di bawah 1600px. Di bawah 1280px header sudah penuh: semua keadaan ikon saja
(isian accent = diambil, ikon Prohibit = mati) dan tulisan brand disembunyikan. Kata dan bentuk
yang membedakan keadaan, bukan warna saja.

Klik chip memfokuskan Bridgecast, jadi `Keys taken` hanya terlihat saat jendela terlihat tetapi
tidak fokus. Itu memang kasus yang ingin dijelaskan.

**Settings > Clicker**, di bawah switch yang ada:
- Hint (menggantikan yang lama): `While something is on air and no Bridgecast window is focused, the
  keys below go to Bridgecast instead of other apps. This includes the same keys on your keyboard.`
- Tiga baris `Next`, `Previous`, `Black`, masing-masing tombol toggle (`aria-pressed`) per nama.
  Nonaktif saat switch mati.
- Saat `b` atau `period` aktif: `B and . cannot be typed in other apps while Bridgecast is in the
  background.`
- Daftar kosong: `No keys are selected, so nothing is taken.`
- Mode eksklusif: `An app running as administrator still gets these keys.`
- Fallback di Windows (`problem`): `The key helper could not start. Some apps may still get these
  keys.` (`role="status"`).

## Linux (fase 2, tidak ada di plan ini)
Fase 1: Linux memakai `globalShortcut` dengan daftar tombol yang sama.

Fase 2: per device lewat evdev, helper terpisah (Python, seperti `lo-bridge`) dengan protokol yang
sama:
- Operator memilih clicker (vendor/product, `EVIOCGID`); hanya device itu di-`EVIOCGRAB`, hanya
  saat tidak ada jendela Bridgecast yang fokus. Keyboard lain tidak tersentuh. Tombol lain dari
  clicker hilang selama grab (tanpa `uinput`).
- Berlaku di X11 **dan Wayland**, karena di bawah compositor. Di Wayland ini satu-satunya jalan
  yang andal; `globalShortcut` bisa ditolak.
- Izin: aturan udev `TAG+="uaccess"` untuk VID/PID itu (hanya user yang sedang login). `.deb`
  bisa memasangnya; AppImage butuh satu perintah `pkexec`. Memasukkan user ke grup `input` ditolak:
  memberi akses baca ke semua keyboard.
- Grab lepas sendiri saat proses mati; hot-plug lewat udev, grab ulang setelah reconnect.
- Tanpa izin atau gagal: `globalShortcut` seperti sekarang.

## Risiko
- Antivirus atau SmartScreen bisa menandai exe tanpa tanda tangan yang memasang hook keyboard.
  Gagalnya aman (fallback), tetapi fitur utama hilang.
- Hook lain (AutoHotkey, software clicker, IME) bisa berebut urutan; pasang ulang tiap 5 detik
  menaruh hook Bridgecast di depan.
- Operator menyunting di PowerPoint atau Word sambil Bridgecast terbuka: panah mati di sana.
  Dijawab oleh chip dan satu klik untuk mematikan.
- Clicker fisik belum pernah diuji sama sekali (juga tidak di spike).

## Cek lapangan (Windows, dengan clicker fisik)
0. Off air (STANDBY): Word fokus menerima clicker dan panah; chip `Keys free`.
1. Deck on air, Word fokus: Next/Prev clicker menggeser slide, kursor Word diam. Panah keyboard juga diam.
2. Aplikasi yang sebelumnya lolos (catat namanya): sekarang tidak menerima tombol.
3. Klik ke jendela operator, Prepare, dan dialog file Bridgecast: panah dan PageUp/Down bekerja
   normal di kolom teks.
4. Alt+Left, Win+panah, Ctrl+PageDown di aplikasi lain tetap jalan.
5. Tahan tombol: slide maju satu kali; setelah dilepas tidak ada tombol tersangkut.
6. Tekan dan tahan panah, sambil Alt+Tab ke Bridgecast dan balik: tidak tersangkut.
7. Chip: `Keys taken` saat Word fokus dan jendela operator terlihat. Klik mematikan; Word
   menerima panah lagi.
8. Notepad "Run as administrator" fokus: tombol sampai ke Notepad (batasan yang diketahui).
9. Tombol B/layar hitam dan F5/Esc clicker: catat apa yang dikirim; aktifkan di Settings; Black
   bekerja dari latar.
10. Software vendor clicker (mis. Logitech Presentation) berjalan: Next/Prev tetap menggeser
    slide dan Word diam; satu tekan maju satu kali.
11. Task Manager, matikan `key-bridge.exe`: kembali dalam beberapa detik. Hapus/ganti nama exe:
    Settings menampilkan pesan fallback, clicker tetap jalan seperti dulu.
12. Tutup Bridgecast paksa: tidak ada `key-bridge.exe` tertinggal, tombol normal.
13. `key-bridge.exe --selftest` lulus.
14. Antivirus bawaan tidak memblokir installer atau helper.

## Jawaban user (2026-11-29)
1. Tombol diambil hanya saat ada yang on air (deck tampil di Program), tidak ada jendela
   Bridgecast yang fokus, dan setting aktif. Off air: tombol kembali ke aplikasi lain.
2. Tombol injected **ikut ditangkap** (software vendor seperti Logitech Presentation menyuntikkan
   tombol). Hanya injeksi bertanda milik Bridgecast yang diteruskan.
3. Tombol ekstra yang tidak dipilih diteruskan ke aplikasi lain.
4. Clicker user mengirim PageUp/PageDown dan panah Kiri/Kanan; default tetap.
5. Tanpa hotkey global.
