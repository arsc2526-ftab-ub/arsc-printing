# Local Printing Runbook (Local-First Simulation)

Panduan operasional dan pengujian local-first ARSC Printing untuk pengembang dan operator.
Protokol ini menjalankan seluruh alur pemesanan, persetujuan admin, antrean pekerjaan cetak (print job), serta worker lokal secara deterministik tanpa memerlukan koneksi ke database produksi, server HP t530, atau printer fisik.

---

## 1. Prasyarat Lingkungan

- **Runtime**: Node.js `>= 22.0.0` (terverifikasi `v24.13.0` pada mesin pengembang) atau Bun `>= 1.3.0` (terverifikasi `v1.3.10`).
- **Package Manager**: Bun (sesuai `bun.lockb`).
- **Sistem Operasi**: Windows 11 / WSL2 / Linux.
- **Port Jaringan Lokal**: Port `3000` (Next.js web app) dan port loopback `54321` (jika menggunakan Supabase lokal).

---

## 2. Menjalankan Aplikasi dalam Mode Lokal (`ARSC_LOCAL_*`)

Sistem keamanan backend menerapkan **fail-closed**: backend API menolak melayani permintaan cetak jika mendeteksi konfigurasi remote atau tidak lengkap.

Untuk menjalankan Next.js dalam mode simulasi lokal, sediakan variabel lingkungan berikut:

```bash
# Backend local boundary configuration (Loopback only)
ARSC_LOCAL_MODE=true
ARSC_LOCAL_SUPABASE_URL=http://127.0.0.1:54321
ARSC_LOCAL_SUPABASE_SERVICE_ROLE_KEY=synthetic-local-service-role-key-only
ARSC_LOCAL_SUPABASE_ANON_KEY=synthetic-local-anon-key-only
ARSC_LOCAL_CAPABILITY_SECRET=synthetic-local-capability-secret-min-32-chars-long
ARSC_LOCAL_CRON_SECRET=synthetic-local-cron-secret-only

# Browser client credentials (pointing to local instance, never production)
NEXT_PUBLIC_SUPABASE_URL=http://127.0.0.1:54321
NEXT_PUBLIC_SUPABASE_ANON_KEY=synthetic-local-anon-key-only
```

> **CATATAN**: Gunakan hanya placeholder sintetis untuk pengujian simulasi lokal. Jangan pernah memasukkan URL produksi atau kredensial Supabase remote ke dalam konfigurasi lokal.

Jalankan server pengembangan Next.js:
```powershell
bun run dev
```

Atau gunakan helper script yang secara otomatis memvalidasi loopback:
```powershell
node scripts/local-dev.mjs
```

> **PERINGATAN**: Script `local-dev.mjs` akan segera membatalkan proses (`FATAL`) jika `ARSC_LOCAL_SUPABASE_URL` bukan berupa loopback (`127.0.0.1`, `localhost`, atau `::1`).

---

## 3. Menjalankan Print Worker Lokal

Worker cetak Unit C menggunakan Node.js ESM. Mode default tetap `FakePrinterAdapter`; adapter fisik CUPS hanya aktif jika di-opt-in eksplisit:

```powershell
# Jalankan seluruh test suite resmi (18 test Unit A/B di Bun + 8 test Unit C di Node)
bun run test

# Menjalankan worker simulasi lokal
bun run worker:fake

# Contoh worker fisik setelah antrean CUPS siap
PRINTER_BACKEND=cups CUPS_QUEUE=ARSC_L3210 PRINTER_KEY=epson-l3210 node worker/main.mjs
# Brother DCP-T220 setelah tersambung, driver/queue siap, dan antrean diuji
PRINTER_BACKEND=cups CUPS_QUEUE=BROTHER_DCP_T220 PRINTER_KEY=brother-dcp-t220 node worker/main.mjs
```

`CUPS_QUEUE` harus cocok persis dengan tujuan `lpstat -p`. Jangan daftarkan worker fisik ke backend sampai migration/API mengizinkan `printerKey` non-`fake` dan konfigurasi backend tidak lagi loopback-only; migration cloud wajib melalui audit kolisi, SQL manual, persetujuan owner, dan post-verification. CUPS menerima permintaan cetak, bukan bukti kertas keluar; operator tetap memeriksa hasil fisik sebelum menandai pesanan diserahkan. Adapter menolak `scaleMode=fill` karena semantik crop belum diterapkan.

Opsi `CUPS_MEDIA_A4`, `CUPS_MEDIA_F4`, `CUPS_COLOR_BW`, dan `CUPS_COLOR_COLOR` harus berupa pasangan CUPS `name=value` yang memang muncul di `lpoptions -p <queue> -l`. Epson saat ini mendukung `PageSize=A4` serta `Ink=MONO`/`Ink=COLOR`; PPD-nya tidak menawarkan F4/custom paper, jadi adapter menolak F4. Untuk Brother, tentukan mapping baru setelah driver vendor terpasang dan kemampuan antrean diperiksa.

### Parameter Konfigurasi Worker (Environment Variables)
- `WORKER_ID`: UUID worker (default: random UUID v4).
- `WORKER_SECRET`: Secret acak (default: 32 hex chars). Format token: `<workerId>.<workerSecret>`.
- `PRINTER_KEY`: Identifier printer yang dilayani (default: `fake`).
- `API_BASE_URL`: URL API backend ARSC Printing (default: `http://127.0.0.1:3000`).

---

## 4. Model Status & Siklus Hidup Pesanan

Alur memisahkan status pesanan pelanggan (`orders`) dari status antrean teknis (`print_jobs`):

| Entitas | Status | Makna Operasional |
| :--- | :--- | :--- |
| **Order** | `pending_verification` | Pesanan dibuat oleh pelanggan, menunggu upload bukti bayar & verifikasi admin. |
| **Order** | `approved` | Admin memverifikasi pembayaran & menyetujui cetak. Job dibuat secara transaksional. |
| **Order** | `delivered` | Pesanan fisik telah diserahkan langsung kepada pelanggan di kasir. |
| **Order** | `cancelled` | Pesanan dibatalkan (hanya sebelum job diclaim worker). |
| **Job** | `ready` | Pekerjaan siap diklaim oleh worker yang memiliki target `printerKey` sesuai. |
| **Job** | `claimed` | Worker mengambil lease pekerjaan (durasi 60 detik, heartbeat tiap 20 detik). |
| **Job** | `submitted` | Worker telah menulis submit-intent journal dan berhasil mengirim job ke adapter printer. |
| **Job** | `backend_completed` | Adapter printer melaporkan job selesai diproses (menurut backend printer). |
| **Job** | `failed` | Terjadi kegagalan pasti (file korup, printer error permanen). Tidak auto-reprint. |
| **Job** | `needs_reconciliation` | Terjadi kondisi ambigu (koneksi terputus pasca-submit, crash saat submit, atau ACK hilang). |

---

## 5. Prosedur Pemulihan Crash & Rekonsiliasi Operator

### Boundary Submit-Intent
Worker wajib melakukan `fsync` pada jurnal disk lokal sebelum menyentuh adapter printer:
1. **Crash sebelum `submit_intent`**: Pada startup berikutnya, worker melihat job belum menyentuh printer, jurnal dibersihkan dengan aman, dan klaim dilepaskan.
2. **Crash pada / setelah `submit_intent`**: Worker memeriksa apakah ada receipt tersimpan. Status **TIDAK PERNAH** disubmit ulang secara otomatis untuk mencegah duplikasi cetak fisik. Job otomatis dialihkan ke `needs_reconciliation`.

### Tindakan Rekonsiliasi Admin
Pada dashboard admin `/admin`, pesanan berstatus `needs_reconciliation` menampilkan tombol rekonsiliasi eksplisit:
- **Tandai Selesai**: Jika operator memeriksa printer dan mendapati fisik dokumen telah tercetak (`resolution: backend_completed`, `reasonCode: OPERATOR_VERIFIED`).
- **Reprint Baru**: Jika dokumen terbukti belum tercetak dan perlu dicetak ulang. Wajib menyertakan parameter `acknowledgeDuplicateRisk: true` yang akan menerbitkan revisi baru (`revision: 2`).

---

## 6. Retensi Data & Kebijakan Cleanup

- **Dokumen Pelanggan**: Disimpan dalam private storage bucket `documents`. Signed URL diterbitkan hanya dengan masa berlaku 60 detik (`expiresIn: 60`).
- **Bukti Pembayaran**: Disimpan pada direktori terpisah dengan otorisasi admin-only.
- **Worker Local Temp**: File PDF yang didownload worker disimpan di `.worker-tmp/` dan **selalu dihapus** (`fs.unlinkSync`) pada blok `finally` setelah proses selesai atau gagal.

---

## 7. Batasan & Item yang BELUM Diverifikasi (`[U]`)

Laporan audit teknis menegaskan bahwa item berikut **belum diverifikasi pada database nyata**:
1. **Eksekusi SQL & RLS**: Belum diuji terhadap instance PostgreSQL lokal aktif (karena Docker & Supabase CLI belum diaktifkan).
2. **Konkurensi SKIP LOCKED**: Uji konkurensi saat ini dijalankan terhadap mock HTTP in-memory.
3. **Driver CUPS & Perangkat Keras**: Baseline audit ini mendahului pengujian fisik; status terbaru dicatat di bawah pada uji perangkat fisik.

---

## 8. Persiapan Fase Berikutnya: Integrasi HP t530

Setelah aplikasi dan worker lokal stabil serta disetujui:
1. Verifikasi server HP t530 via SSH `t530-ai` (terbukti sukses dengan user `openbot`).
2. Instalasi dan konfigurasi driver CUPS pada HP t530 secara terisolasi.
3. Menjalankan worker sebagai service `systemd` pada HP t530 yang terhubung ke backend ARSC Printing.
## Uji perangkat fisik di t530-arsc

**Hasil lokal 2026-11-26:** Alur website staging (`http://127.0.0.1:3180`) → order tamu sintetis → autentikasi admin sintetis/verifikasi bukti → worker → Epson `ARSC_L3210` telah berjalan. Dokumen pembanding adalah PDF A4 tepat tiga halaman di `E:\OpenBot\Shared\arsc-printing-simulasi-tugas-a4-3-halaman.pdf`; CUPS mencatat job `ARSC_L3210-9` selesai dan antrean idle. Setelah tes, orders/jobs/workers/admin sintetis dan objek Storage berjumlah 0. Lembar fisik masih perlu dibandingkan langsung karena status CUPS tidak membuktikan tinta, keterbacaan, atau margin. Seluruh uji memakai staging lokal: API `127.0.0.1:18490`, DB `127.0.0.1:18492`; port `18480`/`18432` dipakai tunnel SSH yang sudah ada. Tidak ada Cloud atau Vercel yang disentuh.

CUPS hanya menerima koneksi loopback. Jalankan worker di t530-arsc dengan akses ke antrean CUPS lokal. Host cadangan t530 pribadi tetap untuk backup.

- Epson L3210 terdeteksi lewat USB sebagai `04b8:1188` dan memakai antrean `ARSC_L3210` dengan PPD ESC/P-R L3250. Gunakan `media=A4` dan `Ink=MONO` atau `Ink=COLOR`. PPD ini hanya menawarkan ukuran tetap. US Legal adalah 216 × 356 mm. F4 harus punya ukuran F4 yang terverifikasi di driver sebelum ditawarkan untuk cetak otomatis.
- Brother DCP-T220 disiapkan sebagai antrean terpisah `BROTHER_DCP_T220`, tetapi printer belum terhubung dan queue belum dibuat/diverifikasi. Driver Install Tool resmi Debian sudah diunduh ke `/home/arsc/arsc-printing-worker/drivers/brother/linux-brprinter-installer-2.2.6-0.gz` pada `t530-arsc` dan arsip gzip lolos pemeriksaan integritas lokal. Tool belum dijalankan atau driver dipasang. Untuk USB, [panduan resmi Brother](https://support.brother.com/g/b/faqend.aspx?c=id&faqid=faq00100556_000&lang=en&prod=dcpt220_all) meminta perangkat disambungkan sebelum menjalankan installer; tool vendor mengubah konfigurasi sistem. Saat printer tiba, cek model/USB ID dan arsitektur host (`x86_64`), sambungkan USB, lalu jalankan installer dan ikuti prompt. Jika memakai driver 32-bit di host amd64, ikuti [prasyarat resmi Brother](https://support.brother.com/g/b/faqend.aspx?c=in&faqid=faq00100678_000&ftype3=100257&lang=en&pfs=1&prod=dcpt220_all). Cocokkan URI USB sebelum membuat queue; catat opsi warna/media dari `lpoptions -p BROTHER_DCP_T220 -l`. Epson tetap jadi tujuan utama sampai Brother lulus uji.
- Gunakan PDF sintetis bertanda jelas untuk uji A4 hitam putih dan warna; opsi F4 disembunyikan dari formulir karena belum didukung printer aktif. Cek job lewat IPP dan cocokkan ukuran/lembar di baki. Penerimaan CUPS bukan bukti kertas keluar.
- Jika CUPS melaporkan `media-empty-error` atau `media-empty-warning`, worker menyimpan `PAPER_OUT` dan mengalihkan job ke `needs_reconciliation`. Isi baki, periksa apakah ada hasil utuh atau sebagian, lalu rekonsiliasi. Cetak ulang hanya sebagai tindakan admin eksplisit setelah memeriksa kemungkinan halaman ganda. Sensor printer/driver mungkin tidak melaporkan baki kosong; petugas tetap memeriksa fisik.
- Jika hasil job ambigu, rekonsiliasi sebelum mencetak ulang. Untuk dokumen nyata, verifikasi retensi spool CUPS dan jadwal penghapusan unggahan aplikasi.

Uji dari browser di staging dengan akun sintetis dan satu worker aktif per antrean:

| Peran | Hasil yang harus terlihat |
| --- | --- |
| Pelanggan (alur aktif) | Pesanan memakai pembayaran QRIS per pesanan dan unggah bukti; admin memverifikasi pembayaran lalu menyetujui cetak. Tidak ada sistem saldo akun atau jalur anggota otomatis. Pelanggan hanya dapat melihat pesanannya melalui capability sesi. |
| Admin Printing | Dapat memeriksa pembayaran, menyetujui tamu, merekonsiliasi kiriman ambigu, dan menyerahkan hasil. |
| Worker | Token hanya berlaku untuk worker yang terdaftar. Restart atau koneksi putus setelah pengiriman tidak mengirim ulang pekerjaan yang sama. |

### Sesi lokal Epson

Website lokal berjalan di http://127.0.0.1:3100. Akun operator lokal memakai `operator@arsc.local`. Pada akun Windows yang membuat kredensial, perintah ini menyalin password lokal dari penyimpanan terenkripsi Windows ke clipboard.

```powershell
$secure = (Get-Content -Raw E:/OpenBot/Tools/arsc-printing-local-admin.dpapi).Trim() | ConvertTo-SecureString
Set-Clipboard ([Net.NetworkCredential]::new('', $secure).Password)
```

Tempel di halaman admin lokal. Worker `arsc-printing-local` berjalan di t530-arsc dengan config privat. Sesi web dan dua tunnel SSH berjalan di workstation. Setelah reboot workstation, jalankan tunnel ke simulator t530 untuk port 18480 dan reverse tunnel ke t530-arsc untuk port 18480 serta 3100, lalu jalankan Next.js pada 127.0.0.1:3100 dengan konfigurasi lokal. Jangan menggunakan kredensial atau database Cloud untuk alur ini.
