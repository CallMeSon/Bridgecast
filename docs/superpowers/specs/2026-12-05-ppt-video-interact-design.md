# PPT native: video otomatis, Interact, dan gambar tanpa cursor

Status: disetujui user 2026-12-05, dengan pilihan per deck antara otomatis dan Interact. Belum ada kode. Tes PowerPoint sungguhan diizinkan, dikerjakan di sesi berikutnya.

## Tujuan

Semua isi PPT berjalan baik di output tanpa operator membetulkan file di PowerPoint, dan gambar yang dilihat penonton bersih dari cursor (kata user: "goal utama dan harus di capai").

Keputusan user (2026-12-05):

- Per deck ada pilihan cara memulai video: otomatis, atau lewat Interact.
- Interact bekerja langsung di gambar deck, seperti pada web deck.
- Untuk cursor, pakai cara web deck bila bisa. Bila tidak bisa, show hanya di monitor tujuan.

Di luar cakupan: pindah dari Electron, pause atau geser waktu video PPT lewat bar sendiri, dan rute suara saat PowerPoint milik user sudah terbuka.

## Keadaan sekarang

- `Test bridgecast.pptx` slide 2 memakai video "In Click Sequence", bawaan PowerPoint. Bridgecast mengikuti file, jadi video butuh satu Next (`step 0/1`).
- `ppt-bridge` membuka file read-only tanpa jendela edit, lalu menjalankan show berukuran Canvas.
- `SlideMeta.clicks` dihitung saat impor, dan reducer membatasi langkah dengan angka itu.
- Deck native berikutnya dibuka lebih dulu di belakang.

## 1. Video otomatis

Pilihan **Start videos** di Deck settings, hanya untuk deck native: **Automatically** atau **By Interact**. Awalnya Automatically, juga untuk deck lama (usulan kami, belum dikoreksi user).

- Automatically: media on-click pertama di tiap slide mulai sendiri setelah animasi klik sebelum media itu selesai. Tanpa animasi sebelumnya, media mulai begitu slide masuk. Media on-click berikutnya di slide yang sama tetap menunggu Next.
- By Interact: video menunggu sampai operator mengkliknya lewat Interact (bagian 2). Pemicu di file tidak diubah, jadi Next tetap bisa memulainya bila file memintanya (usulan kami).
- Media yang dipicu dengan mengklik objek lain tidak berubah.
- Deck yang dibuka di belakang tidak boleh memutar atau membunyikan video. Saat naik, video slide pertama mulai dari detik 0.
- Mengganti pilihan pada deck yang on air berlaku setelah deck itu turun, supaya gambar tidak terputus.

Pendekatan:

- **Dipilih:** bridge mengubah pemicu media menjadi After Previous di presentasi yang terbuka di memori. File tidak pernah disimpan. Bridge mengembalikan jumlah klik per slide sesudah perubahan, dan Bridgecast memakai angka itu. PowerPoint sendiri yang menjalankan videonya.
- Ditolak, Bridgecast menekan Next sendiri: Prev ke langkah 0 akan langsung maju lagi.
- Ditolak, mengubah file saat impor: file kerja user berubah, dan Edit in PowerPoint ikut menampilkannya.

## 2. Interact

Tombol **Interact** di monitor Program untuk deck native yang on air, dengan aturan dan kata yang sama seperti web deck. Esc mematikannya, dan saat Freeze, Black, KV, Zoom, atau fallback, Interact mati.

**Keputusan (2026-12-05, terbukti di `.superpowers/ppt-spike/REPORT.md` bagian "Run 2026-12-05"):** Semua pesan klik Win32 (`PostTop`, `PostDeepestChild`, `SendDeepestChild`, `SetCursorAndPostChild`) diabaikan oleh PowerPoint saat jendela show tidak aktif/tertutup. Karena itu Interact untuk deck native memakai **COM hit-test**, bukan klik sintetis: operator mengklik pratinjau Program, Bridgecast memetakan titik tersebut ke koordinat slide, mencari shape di bawahnya lewat COM, lalu menjalankan aksinya (`ActionSettings`, `Hyperlink.Follow()`, atau media `Player.Play()`/`Pause()`), tanpa menggerakkan cursor Windows dan tanpa memindahkan fokus dari konsol. (Batasan COM: trigger `InteractiveSequences` tidak punya metode COM untuk dijalankan.)

## 3. Gambar tanpa cursor

Web deck bersih karena jendelanya diparkir di luar semua layar. Cara yang sama pernah membekukan gambar PowerPoint.

**Keputusan (2026-12-05, terbukti di `.superpowers/cursor-spike/REPORT.md`):**

1. **Jalur utama — jendela mirror (DWM thumbnail):** Capture jendela mirror yang diparkir di luar semua layar, bukan jendela show. Mirror berisi DWM thumbnail langsung (`DwmRegisterThumbnail`) dari jendela show; jendela show tetap di layar seperti sekarang agar PowerPoint terus merender (video, animasi, model 3D tetap bergerak, 0 cursor di setiap frame, tidak pernah hitam). WinEvent hook (`EVENT_OBJECT_DESTROY` / `EVENT_OBJECT_HIDE`) wajib menutup mirror seketika saat jendela show hilang agar gambar tidak menjadi hitam.
2. **Cadangan bila mirror gagal dibuat — Windows Graphics Capture tanpa cursor:** Program harus tetap berjalan dengan gambar bergerak dan hanya cursor yang disembunyikan, jadi cadangannya **bukan** PNG diam dan **bukan** capture langsung jendela show. Gunakan jalur Windows Graphics Capture dengan cursor dimatikan (`GraphicsCaptureSession.IsCursorCaptureEnabled = false`) pada jendela show di helper (draf: `.superpowers/cursor-spike/helper/Wgc.cs`).
3. **Cadangan terakhir:** Hanya bila keduanya (mirror dan WGC) gagal, tampilkan PNG slide dan laporkan ke operator (jangan pernah menampilkan pointer).

Diterima bila tidak ada cursor di preview, HDMI, OMT, dan NDI selama pointer berada di atas area jendela show, dan video serta animasi tetap bergerak. Aturan lama tetap: tidak pernah hitam, tidak pernah desktop.

## Uji

- Unit: jumlah klik sesudah perubahan, pilihan dan nilai bawaannya, pemetaan titik klik, dan syarat Interact.
- PowerPoint sungguhan, atas izin user: `Test bridgecast.pptx` (video slide 2 mulai sendiri, Next berikutnya ke slide 3, Prev kembali), video di slide pertama, dua video di satu slide, animasi klik sebelum video, deck yang dibuka di belakang tetap diam, serta file asli tidak berubah (hash sama).
