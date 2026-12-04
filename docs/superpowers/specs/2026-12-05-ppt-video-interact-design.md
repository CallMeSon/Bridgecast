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

Tombol **Interact** di monitor Program untuk deck native yang on air, dengan aturan dan kata yang sama seperti web deck. Klik di gambar diteruskan ke titik yang sama di jendela show: play atau pause video, link, tombol, dan trigger. Esc mematikannya.

- Klik dikirim ke jendela show tanpa menggerakkan cursor Windows dan tanpa memindahkan fokus dari konsol.
- Klik di area kosong dapat memajukan show, seperti di PowerPoint. Posisi dari PowerPoint tetap menang atas posisi Bridgecast.
- Saat Freeze, Black, KV, Zoom, atau fallback, Interact mati.

Belum terbukti: apakah show PowerPoint menerima klik yang dikirim dengan cara ini. Uji dulu. Bila gagal, laporkan ke user sebelum memilih cara lain.

## 3. Gambar tanpa cursor

Web deck bersih karena jendelanya diparkir di luar semua layar. Cara yang sama pernah membekukan gambar PowerPoint. Spike `dev/.superpowers/cursor-spike/` mengukur tiga cara: `getDisplayMedia`, parkir dengan sisa satu piksel di layar, dan helper Windows Graphics Capture dengan cursor dimatikan. Cara dipilih dari hasil ukur dan ditambahkan di sini.

Diterima bila tidak ada cursor di preview, HDMI, OMT, dan NDI selama pointer berada di atas area jendela show, dan video serta animasi tetap bergerak. Aturan lama tetap: tidak pernah hitam, tidak pernah desktop.

## Uji

- Unit: jumlah klik sesudah perubahan, pilihan dan nilai bawaannya, pemetaan titik klik, dan syarat Interact.
- PowerPoint sungguhan, atas izin user: `Test bridgecast.pptx` (video slide 2 mulai sendiri, Next berikutnya ke slide 3, Prev kembali), video di slide pertama, dua video di satu slide, animasi klik sebelum video, deck yang dibuka di belakang tetap diam, serta file asli tidak berubah (hash sama).
