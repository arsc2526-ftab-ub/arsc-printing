# Audit ARSC Printing Preview

Dasar audit: kode kandidat pada branch feat/redesign-v2 dan laporan pengguna tentang Chrome. Uji E2E sebelumnya melalui API dengan worker simulasi belum membuktikan tampilan Chrome atau jalur anggota.

| Temuan | Bukti di kode | Kriteria verifikasi |
|---|---|---|
| 1 dan 3. Pratinjau tertutup, muncul sebelum pengaturan, dan bergantung pada penampil PDF Chrome | order/page.tsx membungkus LivePDFPreview di details tertutup. Komponen membuka URL blob dalam iframe dengan sandbox kosong. Ini penyebab yang masuk akal untuk blokir penampil bawaan yang dilaporkan, perlu dibuktikan di browser. | Pilih PDF sintetis. Halaman pertama tampil tanpa klik, setelah Orientasi dan sebelum Catatan. Uji ganti berkas dan PDF rusak. |
| 2. Harga mengabaikan tata letak | order/page.tsx menghitung halaman PDF × salinan × tarif. API upload menghitung ulang dengan rumus yang sama dan menyimpan amount_due. CUPS sudah mengirim number-up. | 10 halaman 2-up satu salinan Rp2.500 hitam putih. 9 halaman 2-up tiga salinan 15 lembar, Rp7.500. Batas kerja tetap memakai jumlah halaman sumber. |
| 4. Tombol mengambang menggandakan CTA | layout memasang CreateOrderFab. Home sudah punya CTA di hero dan navigasi bergerak punya tujuan Pesan. | CTA utama utuh pada layar sempit dan lebar. |
| 5 dan 6. Navigasi admin tidak cocok dengan panel | AdminShell memakai #pesanan, #rekap, #perangkat. Admin merender orders, summary, workers. Header sticky dengan z-30 dapat menutupi tujuan scroll. Rekap dan perangkat memang ada setelah login operator. | Uji semua tujuan dengan keyboard di desktop dan drawer. Judul tujuan tampak utuh. |
| 7 dan 8. Kontak terlalu luas dan memakai nama pribadi | copy.ts dan COPY_MANIFEST.json memuat Telegram serta Arina. | WhatsApp dan nama layanan konsisten. |
| 9. Aksi QRIS tampil sebagai tautan teks | order/page.tsx menaruh tautan bergaris bawah di bawah gambar. | Tombol pindai atau buka QRIS punya hierarki, area sentuh dan fokus yang jelas. Audit visual juga perlu mencakup home, lacak, sukses, login, serta admin. |
| 10. Anggota belum punya jalur cetak | Login hanya di /admin/login. Pesanan anonim dibuat dengan status pembayaran pending tanpa pemilik Auth. RPC approve dan claim mensyaratkan pembayaran terverifikasi. | Akun anggota terverifikasi bisa membuat pesanan tercatat dan job tanpa persetujuan operator. Operator dapat melihat tagihan dan menandai pembayaran. Tamu tetap diverifikasi sebelum antre. |

## Kontrak anggota yang perlu diuji

Status pembayaran dan status pekerjaan cetak harus dapat berubah terpisah. Gunakan keanggotaan terverifikasi dari sumber resmi, identitas Auth pada pesanan, dan pembuatan job atomik yang tetap idempoten saat pengguna mengulang permintaan. Batasi akses anggota ke pesanannya sendiri. Uji pemisahan akun, pengulangan permintaan, anggota dicabut, pembayaran tertunda, kegagalan printer dan percobaan membaca berkas orang lain. Akun uji perlu memakai dua peran terpisah di staging dan kata sandi disampaikan melalui kanal pribadi yang sesuai. Jangan alihkan akun anggota ke panel operator.

## Batas bukti

Kode menunjukkan jalur yang menyebabkan keluhan. Tampilan pada Chrome pengguna, semua breakpoint, dan cetak fisik belum dibuktikan dalam audit ini.

## Hasil uji kandidat lokal

- Chromium memuat dan menggambar PDF sintetis 10 halaman tanpa klik pratinjau. Pemilihan 2-up memperbarui ringkasan menjadi 5 lembar dan Rp2.500. Tombol Berikutnya menggambar halaman kedua. Pratinjau berada sebelum catatan petugas.
- Integrasi awal mencampur PDF.js 5.4.296 dari React-PDF dengan worker 5.5.207. Kandidat memakai API dan worker dari paket PDF.js yang sama setelah uji browser mengungkap kegagalan awal.
- State layer M3 menetapkan position: relative. Aturan CSS itu mengganggu CTA global yang mencoba memakai fixed. CTA hero tetap menjadi jalur utama di beranda.
- Pemeriksaan kode lintas halaman menemukan tautan kontak setara di footer, lacak, dan konfirmasi. Tautan tersebut berfungsi sebagai aksi pendukung. Tautan antrean memberi akses langsung ke status. Gaya tombol QRIS dinaikkan karena merupakan aksi pembayaran, sedangkan tautan bantuan tetap sekunder. Belum ada verifikasi visual semua halaman.
- Build, pemeriksaan tipe, 36 tes aplikasi, 14 tes worker, dan pemeriksaan registri copy lulus. Tiga tes Supabase dilewati pada putaran ini. Tes browser lokal memakai PDF buatan dan tidak merekam pesanan. Antrean lokal merespons 503 karena backend lokal tidak aktif.
- Perubahan masih lokal. Belum ada Preview baru atau kredensial akun yang siap dibagikan. Akun anggota memerlukan implementasi kontrak di atas. Login demo yang tercantum di kode berlaku untuk simulasi lokal.
