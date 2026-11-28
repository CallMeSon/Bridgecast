# Spike: ambil tombol hanya dari clicker (2026-11-29)

Kode: `native/clicker-spike/` (C# net48, bukan kode produk).

## Kesimpulan

**Desain "Raw Input + WH_KEYBOARD_LL" tidak bisa dipakai.** Hook tidak pernah bisa tahu device
asal sebuah tombol pada saat harus memutuskan telan/lewat:

1. Tombol yang diteruskan: `WM_INPUT` baru datang **setelah** hook return. Menunggu atau
   `PeekMessage` di dalam hook tidak menolong.
2. Tombol yang ditelan hook: `WM_INPUT` **tidak pernah** datang.

Akibatnya `run` tidak akan pernah menelan tombol clicker. Setiap tombol jadi `FALLBACK` dan
diteruskan, dengan tambahan jeda 15-30 ms.

### Bukti (Windows 11 Pro build 26300)

Output `clicker-spike.exe selftest`:

```
probe passed (injected F24, 100 events): raw input seen before the hook returned=0, not seen within 15ms=100, WM_INPUT received in total=100 (key-down: 50)
    time spent in hook: n=100 min=15012us median=15533us p95=30704us max=30947us
probe SWALLOWED (injected F24, 100 events): raw input seen before the hook returned=0, not seen within 15ms=100, WM_INPUT received in total=0 (key-down: 0)
    time spent in hook: n=100 min=15009us median=15552us p95=30256us max=30470us
probe RegisterHotKey (injected F23, 100 events): raw input seen before the hook returned=0, not seen within 15ms=100, WM_INPUT received in total=50 (key-down: 0), WM_HOTKEY=50
    time spent in hook: n=100 min=15008us median=15478us p95=30666us max=31408us
PASS injected Right passes: cursor moved (line 1 = axbc)
PASS injected PageDown passes: cursor moved down (typed on line index 30)
hook decision latency, injected pass (no wait for raw input): n=24 min=2us median=3us p95=10us max=12us
```

Bukti keyboard fisik (tidak direncanakan): pada satu run selftest awal, ada yang sedang mengetik
di keyboard `VID=05AC PID=024F`. Dari 19 event, tidak ada satu pun yang terkorelasi di dalam
hook. 16 event mendapat `WM_INPUT` sekitar 0,4-0,5 ms **setelah** hook memutuskan (3 sisanya
tombol Ctrl yang kodenya beda antara hook dan Raw Input; sekarang sudah disamakan). Log berisi
ketikan itu sudah dihapus, dan selftest sekarang tidak mencatat tombol asli.

- Tunggu 15 ms menjadi 15 atau 30 ms karena granularitas timer Windows.
- Keputusan tanpa menunggu: median 3 us.
- Batas hook Windows 10 1709+ paling besar 1000 ms
  ([LowLevelKeyboardProc](https://learn.microsoft.com/en-us/windows/win32/winmsg/lowlevelkeyboardproc)).
  Dokumen itu sendiri menyarankan memantau Raw Input daripada hook.

## Pilihan lanjutan (belum ada yang dibuktikan, kecuali disebut)

| Pilihan | Catatan |
| --- | --- |
| Driver filter keyboard (mis. Interception) | Satu-satunya cara yang tahu device **sebelum** tombol diteruskan. Butuh instalasi sebagai Administrator dan reboot. Cek lisensi untuk pemakaian komersial. Belum diuji. |
| Hook `WH_KEYBOARD` global (DLL native) | Teknik yang dikenal untuk digabung dengan Raw Input, karena jalan sesudah Raw Input. Butuh DLL x86 dan x64 yang disuntikkan ke proses lain (risiko antivirus). Belum diuji. |
| `RegisterHotKey` + Raw Input | Terukur: hotkey menelan key-down, Raw Input hanya menerima **key-up**. Device baru diketahui saat tombol dilepas; tombol dari keyboard harus dikirim ulang (lepas hotkey, `SendInput`, daftar lagi). Rapuh: ada jeda, key-repeat rusak. |
| Tetap seperti sekarang (`globalShortcut`) | Tidak membedakan device. |

## Protokol manual (dengan clicker fisik)

Tujuannya memastikan temuan di atas berlaku pada clicker dan keyboard asli.

**Peringatan:** selama `run` berjalan, **semua** tombol dicatat ke layar dan ke
`clicker-spike.log`. Jangan mengetik password. Hapus log setelah selesai.

exe:
`C:\Users\PC\orca\workspaces\ppt-share\dev\native\clicker-spike\bin\Release\net48\clicker-spike.exe`
(build ulang: `dotnet build native/clicker-spike -c Release`). Keluar dari Bridgecast dulu.

1. `clicker-spike.exe list`: catat daftar device.
2. `clicker-spike.exe learn`, lalu tekan satu tombol **clicker**. Pastikan VID/PID yang muncul
   bukan milik keyboard.
3. `clicker-spike.exe run`. Fokuskan Word yang berisi beberapa halaman teks, kursor di tengah.
4. Tekan Next dan Prev di clicker, lalu panah di keyboard.
5. Lihat output:
   - Desain berhasil bila: clicker = `decision=swallow` + `NEXT`/`PREV` + kursor Word diam;
     keyboard = `decision=pass` + kursor Word bergerak.
   - **Perkiraan (desain gagal):** semua baris `correlation=FALLBACK decision=pass`, disusul
     `late raw input: ... AFTER the hook decided` berisi VID/PID yang benar; kursor Word
     bergerak juga untuk clicker.
6. Ctrl+C, lalu `clicker-spike.exe run --block-all`. **Perhatian:** mode ini menelan PageDown,
   PageUp, panah dan Space dari **semua** keyboard sampai Ctrl+C. Tekan tombol clicker dan
   panah. Perkiraan: kursor Word diam, `decision=swallow`, dan **tidak ada** baris
   `late raw input`.
7. Aplikasi elevated: jalankan Notepad "Run as administrator", fokuskan, ulangi langkah 4 dengan
   `run` biasa (tanpa elevasi). Perkiraan (belum diuji): UIPI membuat hook dan Raw Input dari
   proses non-elevated tidak menerima tombol itu, jadi tidak ada baris log dan tombol sampai ke
   aplikasi. Jika Raw Input ternyata tetap datang, akan muncul `heartbeat: ... reinstalling`
   berulang; itu tidak berbahaya.
8. Hot-plug: saat `run`, cabut-pasang dongle (atau matikan-nyalakan Bluetooth clicker).
   Perkiraan: `device removed`, `device arrived`, VID/PID sama.

### Hasil (tempel di sini)

```
list:

learn:

run (Word fokus):

run --block-all:

elevated:

hot-plug:
```

## Yang belum dibuktikan

- Clicker fisik sama sekali belum diuji.
- Hot-plug dan reconnect Bluetooth: kodenya ada, parsing VID/PID lolos selftest, perangkat
  nyata belum.
- Heartbeat: hanya logika keputusannya yang diuji; Windows belum pernah benar-benar mencopot
  hook saat tes.
- Key-repeat: belum diuji dengan tombol fisik.
- Nama produk tidak tersedia di PC ini: membuka device keyboard ditolak (`ERROR_ACCESS_DENIED`).
- `selftest` mengetik ke Notepad sementara; jangan sentuh PC saat jalan (selftest berhenti bila
  Notepad kehilangan fokus, dan tab-nya bisa tertinggal).

## Linux (rencana, tanpa kode)

evdev memberi pemisahan per device secara langsung:

1. Cari `/dev/input/event*` milik clicker, cocokkan vendor/product (`EVIOCGID`).
2. `EVIOCGRAB` pada device itu saja: tombolnya tidak sampai ke aplikasi lain, keyboard lain
   tidak tersentuh. Berlaku di X11 dan Wayland.
3. Baca event, petakan ke Next/Prev. Tombol lain dari clicker diteruskan lewat `uinput` bila
   perlu.
4. Hot-plug lewat udev/inotify; grab ulang setelah reconnect. Grab lepas sendiri saat proses mati.
5. Butuh izin baca `/dev/input` (aturan udev untuk VID/PID itu, dipasang oleh `.deb`; AppImage
   butuh langkah manual). Jangan menyuruh user masuk grup `input`.
