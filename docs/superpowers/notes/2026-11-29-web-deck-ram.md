# Riset RAM Web Deck — Fase 1 (Kode dan Dokumentasi, 2026-12-04)

Brief: `docs/superpowers/notes/2026-11-29-worker-queue/3-web-deck-ram.md`.
Fase 1 ini **hanya menganalisis kode dan dokumentasi resmi** (Electron/web-bridge/WebView2 tidak dijalankan karena ada e2e suite lain yang berjalan). Pengukuran langsung dijadwalkan di Fase 2.

## Ringkasan penyebab dari kode

1. **Bukan karena membuat browser process per deck.** Untuk profil default (`'default'`), `Bridge.Environment` sudah memakai satu `CoreWebView2Environment` (1 browser process `msedgewebview2.exe`), satu GPU process, dan utility process bersama.
2. **Penyebab utama pertumbuhan RAM per web deck:**
   - `WebHost.syncEvent` (`src/main/web/web-host.ts:178-197`) dan `syncPlan` (`src/main/web/host-rules.ts:19-31`) **membuka semua web deck di event aktif sekaligus** begitu event dibuka.
   - Setiap web deck yang dibuka menjadi jendela/halaman aktif berukuran penuh Canvas (mis. `1920x1080`) yang **mematikan background throttling secara permanen** (`native/web-bridge/Bridge.cs:228-233`, `src/main/web/electron-page-backend.ts:104`, `native/web-bridge-linux/bridge.mjs:258-261`) dan menjalankan probe JS setiap 2 detik (`native/web-bridge/PageWindow.cs:38,235-249`, `native/web-bridge-linux/bridge.mjs:492,512-533`).
   - Menurut model proses Chromium/WebView2/Electron, halaman berbeda (lintas situs atau instance terpisah) tetap mendapat **renderer process sendiri** (`msedgewebview2.exe --type=renderer` atau renderer `electron.exe`), meskipun berbagi satu browser process / session. Di Task Manager Windows, proses renderer, GPU, utility, dan crashpad ini semuanya muncul sebagai `msedgewebview2.exe`.
3. **Di UI operator, tile deck tidak melakukan live capture:** `Library.tsx:410-442` dan `Strip.tsx` hanya menampilkan ikon / poster statis (`001.png`). Capture stream aktif (`StreamLayer`) hanya berjalan untuk deck on-air (`OutputView.tsx:349`, `App.tsx:1166-1169`), jendela Prepare bila dibuka (`PrepareView.tsx:916`), dan `WebPrecapture` sementara saat halaman masih berstatus `loading` (`src/renderer/src/components/WebPrecapture.tsx:89-107`, `src/renderer/src/stream.ts:165-172`).

---

## Pertanyaan 1 — Pohon proses dan RAM untuk 1–4 web deck

**Status: Perlu Fase 2 (belum diukur).**

Skrip pengukuran read-only sudah dibuat dan dicek sintaksnya saja (`[System.Management.Automation.Language.Parser]::ParseFile`: 0 error):
- `C:\Users\PC\orca\workspaces\ppt-share\dev\.superpowers\web-ram\measure-web-ram.ps1`
- Mengelompokkan seluruh descendant dari `-RootPid` untuk `electron.exe` dan `msedgewebview2.exe` berdasarkan `--type=` (`browser`, `gpu`, `renderer`, `utility`, `crashpad`) dengan metrik **Private Working Set** (`Win32_PerfFormattedData_PerfProc_Process.WorkingSetPrivate`).

### Langkah persis Fase 2

1. Pastikan tidak ada proses Electron/web-bridge lain berjalan (`Get-Process electron,web-bridge,msedgewebview2 -ErrorAction SilentlyContinue`) dan sisa RAM fisik bebas minimal 4 GB (`Get-CimInstance Win32_OperatingSystem | Select-Object FreePhysicalMemory`).
2. Pastikan build terbaru siap (`npm run build` dan `npm run build:web-bridge:win` jika ada perubahan native).
3. **Skenario A (WebView2 default):**
   - Jalankan Bridgecast di profil data terpisah (mis. `PPT_SHARE_USER_DATA=<temp>` lewat skrip Playwright seperti `e2e/web-bridge-real.mjs` atau `npm run dev`), catat PID `electron.exe` main process (`$rootPid`).
   - Buat/buka event, lalu ukur bertahap pada **0, 1, 2, 3, dan 4 web deck** (tunggu semua deck `ready` + diam 10 detik di tiap tahap). Catat juga variasi **4 domain berbeda** vs **4 deck domain sama** (semua memakai profil `default`; jika ingin uji multi-profil, ubah field `web.profile` pada `deck.json` masing-masing deck sebelum buka event):
     ```powershell
     powershell -NoProfile -ExecutionPolicy Bypass -File "C:\Users\PC\orca\workspaces\ppt-share\dev\.superpowers\web-ram\measure-web-ram.ps1" -RootPid <ELECTRON_MAIN_PID> -Details
     ```
   - Tutup seluruh app dan pastikan `msedgewebview2.exe` dan `web-bridge.exe` anak ikut berhenti.
4. **Skenario B (`PPT_WEB_BACKEND=electron`):**
   - Jalankan app yang sama dengan env `PPT_WEB_BACKEND=electron` (pastikan profil temp bersih atau sama dengan Skenario A) dan ulangi pengukuran untuk **0, 1, 2, 3, dan 4 web deck** memakai perintah yang sama.
5. **Skenario C (isolasi biaya capture/output):**
   - Pada skenario 1 dan 4 deck WebView2, bandingkan kondisi **idle (tidak ada deck on-air)** vs **1 deck on-air dengan output HDMI aktif** untuk memisahkan RAM renderer halaman vs RAM capture/output Bridgecast.

---

## Pertanyaan 2 — Apakah ada jalur yang membuat >1 browser process untuk profil yang sama?

| Jalur | Bisa >1 browser process untuk profil sama? | Bukti kode (`file:line`) |
| --- | --- | --- |
| `profileOf(deckId)` | **Tidak pada pemakaian normal** (selalu `'default'`). Bisa beda folder hanya jika `deck.web.profile` diisi manual di `deck.json`. | `src/main/web/web-host.ts:655-661` membaca `this.lib.getDeck(deckId).web?.profile ?? 'default'`. `src/shared/types.ts:52-53` mendefinisikan `profile?: string`, tetapi `Library.addWebDeck` (`src/main/library.ts:474-494`) dan `setWebUrl` (`497-503`) tidak pernah mengisinya; bahkan `setWebZoom` (`506-515`) tidak menyalin `profile` bila ada. |
| `Bridge.Environment(profile)` (WebView2) | **Tidak dalam kondisi normal** di satu proses `web-bridge.exe`. | `Profiles.Folder` (`native/web-bridge/Profiles.cs:15-24`) memetakan ke `<userData>/<profile>`. `Bridge.Environment` (`native/web-bridge/Bridge.cs:222-237`) menyimpan cache `envs` per `folder` (`Bridge.cs:29`) dengan opsi identik (`228-233`). Semua `Open()` dijalankan sekuensial pada UI thread lewat antrean `Bridge.Run`/`Execute` (`Bridge.cs:112-149`), sehingga tidak ada race `CreateAsync` ganda. *(Catatan minor: key `envs` case-sensitive sementara NTFS case-insensitive, tapi saat ini hanya memakai `'default'`.)* |
| Helper restart & orphan (`web-bridge.exe`) | **Ya, berpotensi saat `web-bridge.exe` hang dan di-kill paksa.** | `WebEngineSupervisor.restart` (`src/main/web/web-engine-supervisor.ts:122-171`) menjaga agar tidak ada dua restart paralel (`restarting`, baris 123) dan memanggil `old.shutdown()`. Namun `WebBridgeEngine.shutdown()` (`src/main/web/web-engine.ts:407-448`) hanya menunggu 5 detik lalu memanggil `live.child.kill()` **pada PID `web-bridge.exe` saja** (komentar eksplisit di `web-engine.ts:409-410`: *"no browser process is killed by the app itself"*). Jika UI thread `web-bridge.exe` macet, `ExitThread()` (`Bridge.cs:65`) dan `Bridge.Shutdown()` (`Program.cs:37`, `Bridge.cs:307-313`) tidak sempat jalan, sehingga `msedgewebview2.exe` lama bisa tertinggal sementara supervisor menyalakan `web-bridge.exe` baru untuk folder profil `default` yang sama (juga jika `electron.exe` crash tanpa Job Object). |
| `ElectronPageBackend` | **Tidak membuka browser process baru**, tetap di dalam proses Electron aplikasi. | Memakai satu `Session` bersama `WEB_PARTITION = 'persist:web'` (`src/main/web/electron-page-backend.ts:15,73-80`) dan satu main process Electron. Tiap deck membuka `BrowserWindow` baru (`92-105`) yang menambah **renderer process** baru, bukan browser process kedua. Saat fallback dari WebView2 (`WebHost.switchBackend`, `src/main/web/web-host.ts:127-152`, `src/main/index.ts:2334`), helper lama di-`dispose()` sebelum pindah. |
| Chrome-on-Linux (`bridge.mjs` + `chrome-signin.ts`) | **Tidak saat normal**, tapi **berpotensi orphan jika helper di-kill paksa**, dan ada proses transient saat `newWindow`. | `browsers` Map (`native/web-bridge-linux/bridge.mjs:229,873-877`) menyimpan 1 `Browser` per `profile`, dengan guard `this.starting ??= this.launch()` (`280-288`). Untuk jendela ke-2+, `newWindow` (`362-381`) memang men-spawn biner Chrome dengan `--user-data-dir` yang sama, yang langsung hand-over ke proses Chrome utama lalu exit (bukan browser process persisten kedua). `GoogleSignIn` (`src/main/web/chrome-signin.ts:35-60,89-98`) menolak start jika `SingletonLock` hidup (`SIGN_IN_PROFILE_BUSY`). Namun bila `WebBridgeEngine.shutdown()` me-`kill()` `bridge.mjs` setelah 5 detik (`web-engine.ts:423`), handler `shutdown()` di `bridge.mjs:1044-1053` terlewati sehingga proses Chrome Linux & `Audio`/`parec` tidak tertutup. |

---

## Pertanyaan 3 — Perilaku resmi Chromium, WebView2, dan Electron saat berbagi satu browser process

> **Catatan tentang Claude Desktop:** Tidak ada dokumentasi resmi Anthropic yang menjelaskan arsitektur internal pembagian proses/WebView di dalam Claude Desktop; karena itu tidak ada klaim internal tentang Claude Desktop di sini. Penjelasan di bawah mengacu pada dokumentasi resmi Chromium, WebView2, dan Electron.

Berbagi **1 browser process** tidak berarti semua halaman berada dalam **1 renderer process**:

1. **WebView2 Process Model** ([Process model for WebView2 apps](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/process-model)):
   Satu `CoreWebView2Environment` (satu User Data Folder) menjalankan **1 browser process**, **1 GPU process**, utility process bersama (Network, Audio, Storage), dan Crashpad. Namun konten web tetap dipisahkan ke beberapa **renderer process** sesuai batas situs (Site Isolation) dan konteks halaman.
2. **Chromium Process Models & Site Isolation** ([Process Models](https://www.chromium.org/developers/design-documents/process-models/), [Site Isolation](https://www.chromium.org/Home/chromium-security/site-isolation/)):
   - Model default adalah **Process-per-site-instance**: setiap instance halaman independen (yang tidak terhubung skrip/`window.opener`) umumnya mendapat renderer process sendiri — termasuk dua jendela/deck yang membuka situs yang sama secara terpisah.
   - Dengan **Site Isolation** (`site-per-process`), setiap situs (`scheme + eTLD+1`, termasuk `<iframe>` lintas-situs) wajib berada di renderer process terpisah sebagai batas keamanan terhadap serangan *Spectre* dan bug renderer.
   - Dalam studi Site Isolation Chromium pada desktop ([chromium.org](https://www.chromium.org/Home/chromium-security/site-isolation/)), biaya memori tambahan dari Site Isolation penuh diperkirakan sekitar **9%–13%** total memori dibanding tanpa isolasi lintas-situs *(angka literatur Chromium, bukan pengukuran Bridgecast)*.
3. **Electron Process Model & Session/Partition** ([Electron Process Model](https://www.electronjs.org/docs/latest/tutorial/process-model), [Electron session](https://www.electronjs.org/docs/latest/api/session), [Electron webPreferences](https://www.electronjs.org/docs/latest/api/structures/web-preferences)):
   - Setiap `BrowserWindow` (atau `WebContents`) menjalankan **renderer process sendiri**, meski semuanya memakai `session` / `partition` yang sama (`persist:web`). `partition` hanya menyatukan cookie, cache, dan storage — bukan menyatukan proses renderer.

**Artinya bagi Bridgecast:** Pertumbuhan RAM saat membuka deck ke-2, ke-3, ke-4 terjadi karena **per-halaman tetap muncul renderer process + V8 + Blink DOM + layer compositor 1920x1080 yang terus aktif**, bukan karena browser process ganda. Rincian MB per tipe proses harus diukur di Fase 2.

---

## Pertanyaan 4 — Opsi penghematan RAM, kompatibilitas SDK, dan risiko

Versi repo saat ini:
- **WebView2 SDK:** `Microsoft.Web.WebView2` **`1.0.2903.40`** (`native/web-bridge/WebBridge.csproj:19`)
- **Electron:** **`^45.2.3`** (`package.json:77`)

Aturan produk yang harus dijaga: **(1) Never black**, **(2) Never desktop**, **(3) HOLD keeps last good frame**, **(4) Sound per page**, **(5) Google sign-in**.

### Fokus khusus: kompatibilitas `MemoryUsageTargetLevel` dan `TrySuspendAsync` terhadap halaman yang sedang di-capture

1. **`CoreWebView2.MemoryUsageTargetLevel = Low`** ([.NET API](https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.core.corewebview2.memoryusagetargetlevel), [Win32 `ICoreWebView2_19`](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2_19)):
   - **Cara kerja:** Best-effort memangkas memori dan **dapat men-swap memori proses ke disk** sambil membiarkan skrip JS dan koneksi jaringan tetap berjalan. Nilainya **tidak kembali ke `Normal` secara otomatis** (aplikasi wajib mengembalikan ke `Normal`).
   - **Saat halaman SEDANG di-capture** (deck on-air di Output/Monitor, atau terbuka di Prepare, atau saat `WebPrecapture`): **Tidak disarankan.** Karena halaman terus menggambar frame dan menjalankan JS/animasi, menyetel `Low` dapat memicu swap-in berulang dari disk dan stutter/frame drop pada capture live.
   - **Saat halaman TIDAK sedang di-capture** (deck off-air setelah `ready`, dan tidak ada jendela Prepare terbuka untuk deck tersebut): **Kompatibel.** Namun di Bridgecast, `PageWindow.OnLiveness` (`native/web-bridge/PageWindow.cs:235-249`) menjalankan `core.ExecuteScriptAsync("1")` setiap 2 detik; jika probe ini tidak dijeda saat deck di-set `Low`, eksekusi JS tiap 2 detik akan terus men-swap memori kembali ke RAM.
2. **`CoreWebView2.TrySuspendAsync()`** ([.NET API](https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.core.corewebview2.trysuspendasync), [Win32](https://learn.microsoft.com/en-us/microsoft-edge/webview2/reference/win32/icorewebview2_3)):
   - **Cara kerja:** Menghentikan timer JS & animasi dan menangguhkan proses renderer (mirip Sleeping Tabs di Edge) untuk mereclaim memori.
   - **Kompatibilitas dengan capture: TIDAK KOMPATIBEL untuk halaman yang sedang di-capture!**
     - Syarat wajib API: `controller.IsVisible` **harus `false`** sebelum memanggil `TrySuspendAsync()` (jika `IsVisible == true`, melempar `COMException` `ERROR_INVALID_STATE`).
     - Menurut dokumentasi Microsoft Learn, saat `IsVisible = false`, WebView2 menjadi transparan dan **tidak dirender** (`PageWindow` hanya menyisakan `BackColor = Color.Black` di `PageWindow.cs:58`). Akibatnya, baik `desktopCapturer` maupun `CapturePreviewAsync` tidak dapat menangkap isi halaman.
     - Selain itu, Microsoft Learn melarang mencampur `TrySuspendAsync`/`Resume` dengan pengaturan manual `MemoryUsageTargetLevel`, dan `PageWindow.OnLiveness` (`PageWindow.cs:240-248`) wajib dimatikan saat suspended agar tidak memicu false `hung`.

### Matriks seluruh opsi

> **Penting:** Semua angka penghematan di bawah adalah **estimasi** berdasarkan arsitektur dan dokumentasi resmi (belum diukur di repo ini; angka pasti perlu Fase 2).

| Opsi | API & Link Resmi | Versi SDK yang Dibutuhkan vs Repo (`1.0.2903.40`) | Risiko ke Aturan Produk | Effort | Perkiraan Penghematan *(Estimasi + Sumber)* |
| --- | --- | --- | --- | --- | --- |
| **A. `MemoryUsageTargetLevel = Low` (hanya deck off-air & non-Prepare) + jeda liveness probe** | Ada: [`CoreWebView2.MemoryUsageTargetLevel`](https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.core.corewebview2.memoryusagetargetlevel) | Butuh **>= `1.0.1823.32`** ([Release Notes](https://learn.microsoft.com/en-us/microsoft-edge/webview2/release-notes/archive#release-sdk-10182332-for-runtime-114)). Repo **`1.0.2903.40` (sudah tersedia)**. | **Rendah**, asalkan wajib dikembalikan ke `Normal` sebelum halaman di-Take / dibuka Prepare, dan hanya diterapkan setelah `frameSeen` (ready). Aman untuk Never black, Never desktop, HOLD, Sound, Google sign-in. | **Kecil** (~20–40 baris di `PageWindow.cs`/`Bridge.cs` + sinkron status dari `WebHost`). | **Sedang pada Private Working Set** *(estimasi ~30–60% working set halaman idle via trimming/disk swap; sumber: dokumentasi Microsoft Learn bahwa memori proses dapat di-swap ke disk; wajib ukur Fase 2)*. |
| **B. Lazy-open / standby (hanya buka on-air + Up Next/terpilih + Prepare; deck lain tampilkan poster `001.png`)** | Murni logika `WebHost.syncPlan` (`src/main/web/host-rules.ts:19-31`, `web-host.ts:178-197`) | Tidak butuh API WebView2 baru (berlaku di **semua backend**: WebView2, Electron, Chrome Linux). | **Rendah–Sedang:** aman untuk Never black/desktop/HOLD/Sound/Google sign-in (profil tetap persisten). **Risiko utama:** jika operator melompat acak ke deck yang belum dibuka, Take harus menunggu halaman open + `ready` (dimitigasi dengan pre-open deck `Next` dan deck yang diklik/dipilih operator). | **Sedang** (ubah `syncPlan` agar pre-warm `onAir` + `next` + `selected` + `prepare`, dan bedakan status UI `standby` vs `loading`). | **Terbesar: estimasi ~100% RAM renderer per web deck yang belum dibuka** *(estimasi arsitektural: proses renderer & buffer halaman tidak dibuat sama sekali sampai dibutuhkan)*. |
| **C. `TrySuspendAsync()` (`IsVisible = false`) untuk deck off-air** | Ada: [`CoreWebView2.TrySuspendAsync`](https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.core.corewebview2.trysuspendasync) + [`IsVisible`](https://learn.microsoft.com/en-us/dotnet/api/microsoft.web.webview2.core.corewebview2controller.isvisible) | Butuh **>= `1.0.774.44`** ([Release Notes](https://learn.microsoft.com/en-us/microsoft-edge/webview2/release-notes/archive#release-sdk-1077444-for-runtime-89)). Repo **`1.0.2903.40` (sudah tersedia)**. | **Tinggi pada Never black** jika tidak dijaga ketat: `IsVisible = false` membuat jendela berhenti render (`Color.Black`). Wajib `IsVisible = true` + `Resume()` + tunggu frame baru sebelum Take/Prepare diizinkan. Juga perlu jeda liveness probe agar tidak dianggap `hung`. Aman untuk Sound & Google sign-in. | **Sedang–Tinggi** (state suspend/resume + ready-gate ulang + tidak boleh dicampur dengan `MemoryUsageTargetLevel`). | **Sedang–Besar** *(estimasi lebih besar daripada `MemoryUsageTargetLevel = Low` karena timer/animasi berhenti & memori renderer di-reclaim, namun tetap lebih kecil daripada Lazy-open; sumber: Microsoft Learn)*. |
| **D. Electron `setBackgroundThrottling(true)` untuk halaman off-air** | Ada: [`webContents.setBackgroundThrottling`](https://www.electronjs.org/docs/latest/api/web-contents#contentssetbackgroundthrottlingallowed) | Electron `^45.2.3` (sudah tersedia). *(Tidak bisa di WebView2 per halaman karena flag di `Bridge.cs:228-233` berlaku global per environment).* | **Rendah** di Electron backend bila disetel `false` kembali saat on-air, Prepare, atau `WebPrecapture`. Di WebView2 **berisiko fatal** jika flag environment dihapus karena jendela on-air diparkir off-screen. | **Kecil** (di `electron-page-backend.ts` saja). | **Kecil untuk RAM, membantu CPU** *(estimasi; tidak mengurangi jumlah proses renderer)*. |
| **E. Flag Chromium `--process-per-site`** | Ada: [`WebView2 Browser Flags`](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/webview-features-flags) & [`Chromium Process Models`](https://www.chromium.org/developers/design-documents/process-models/) | Lewat `CoreWebView2EnvironmentOptions` (`Bridge.cs:228`). Microsoft menyarankan tidak mengandalkan flag browser internal di produksi. | **Sedang:** jika banyak deck memakai situs yang sama (mis. Canva), 1 halaman berat/hang/crash bisa membuat **deck on-air di situs yang sama ikut hang/crash** (`HOLD`). Aman untuk Google sign-in. | **Kecil** (tambah 1 flag di `Bridge.cs` / `index.ts`). | **Nol** jika domain berbeda; **Besar hanya jika >=2 deck membuka domain sama** *(estimasi: menghilangkan duplikasi renderer per situs; sumber: Chromium Process Models)*. |
| **F. Flag `--renderer-process-limit=N` atau `--disable-site-isolation-trials`** | Ada: [`Chromium Site Isolation`](https://www.chromium.org/Home/chromium-security/site-isolation/), [`WebView2 Browser Flags`](https://learn.microsoft.com/en-us/microsoft-edge/webview2/concepts/webview-features-flags) | Tersedia di `CoreWebView2EnvironmentOptions` / `app.commandLine`. | **Tinggi (keamanan & stabilitas live show):** menonaktifkan Site Isolation membuka risiko kebocoran memori lintas situs di profil yang berisi sesi login Google/Canva, serta memicu crash/lag lintas deck. | **Kecil**. | **Estimasi ~9%–13% total memori browser** untuk menonaktifkan full Site Isolation *(angka studi desktop di dokumentasi Chromium Site Isolation, bukan pengukuran Bridgecast)*. |
| **G. Menurunkan resolusi/fps capture tile atau monitor** | — | — | **Tinggi jika menurunkan resolusi window/video-only pertama:** komentar `stream.ts:113-126` mencatat Chromium memakai format requester pertama untuk semua video-only capture (termasuk monitor & Prepare). Selain itu, tile di `Library`/`Strip` sudah statis (`001.png`). | **Kecil**. | **Sangat kecil untuk RAM multi-deck** *(karena deck off-air tidak di-capture setelah `ready`)*. |
| **H. Berbagi 1 Electron `session`/`partition`** | Ada: [`Electron session`](https://www.electronjs.org/docs/latest/api/session) | Electron `^45.2.3`. **Sudah diterapkan:** `WEB_PARTITION = 'persist:web'` (`electron-page-backend.ts:15,75`). | Tidak ada perubahan. | **Sudah ada**. | **0 MB tambahan** *(sudah diterapkan; `partition` juga tidak menggabungkan proses renderer menurut Electron Process Model)*. |

---

## Rekomendasi Berperingkat (Perubahan Terkecil dengan Penghematan Terbesar Lebih Dulu)

1. **Peringkat 1 — `CoreWebView2.MemoryUsageTargetLevel = Low` untuk halaman off-air + jeda liveness probe saat off-air (Windows WebView2)**
   - **Alasan:** Perubahan kode paling kecil dan terlokalisasi (`PageWindow.cs`, `Bridge.cs`, sinkron status dari `WebHost`), memakai API resmi yang sudah ada di SDK repo (`1.0.2903.40`), dan risikonya rendah terhadap *Never black* karena halaman tidak perlu diset `IsVisible = false` dan siap dikembalikan ke `Normal` saat akan naik ke Prepare/air. *(Efek nyatanya pada Private Working Set dan latensi swap-in perlu dibuktikan di Fase 2.)*
2. **Peringkat 2 — Lazy-open / standby di `WebHost.syncPlan` (buka hanya on-air + Up Next + deck terpilih/Prepare; deck lain tetap poster `001.png`)**
   - **Alasan:** Memberikan penghematan RAM **terbesar** (menghilangkan 100% renderer process untuk deck yang tidak sedang dipakai) dan berlaku lintas **semua backend** (WebView2, Electron, maupun Chrome Linux). Effort sedang karena perlu pre-open cerdas untuk `Up Next` / deck terpilih agar tidak terasa delay oleh operator. *(Bisa digabungkan dengan Peringkat 1 untuk sisa deck yang terbuka.)*
3. **Peringkat 3 — `TrySuspendAsync()` (`IsVisible = false`) hanya jika Lazy-open dianggap terlalu lambat saat lompat deck acak**
   - **Alasan:** Menghemat lebih dalam dibanding `MemoryUsageTargetLevel = Low` karena menghentikan JS/animasi, tetapi butuh orkestrasi lebih rumit (`IsVisible = true` + `Resume()` + menunggu frame tergambar ulang agar tidak menabrak aturan *Never black*).
4. **Opsional / Perbaikan keandalan (bukan penghemat utama):**
   - Pasang pembersihan proses turunan (mis. Windows Job Object untuk `web-bridge.exe` atau `taskkill /T` sebagai fallback setelah timeout 5 detik di `WebBridgeEngine.shutdown`, dan pembersihan serupa untuk `bridge.mjs`) agar restart/crash tidak meninggalkan orphan `msedgewebview2.exe` / Chrome.
   - **Tidak disarankan:** `--disable-site-isolation-trials` / `--renderer-process-limit` (penghematan kecil dibanding risiko keamanan & stabilitas live show), `--process-per-site` (berisiko 1 tab hang menjatuhkan deck on-air di domain yang sama), maupun mengubah `partition` Electron (sudah dishare).
