# Laporan Full Audit `arsc-printing` (Berbasis Bukti)

- **Tanggal Audit:** 13 Desember 2026
- **Repositori:** `E:\managed-projects-handoff\ARSC\arsc-printing`
- **Branch / Commit:** `main` @ `3a41a01`
- **Sifat Audit:** 100% *read-only* (0 perubahan kode, 0 mutasi DB/server, `supabase/.temp/` tidak disentuh)
- **Tim Audit:** Vero (Konsolidasi), Lumi (Frontend/UI/UX + `frontend-master` & `M3_SPEC.md`), Reno (Backend API, Alur End-to-End, Worker CUPS, QA), Kael (Keamanan, Isolasi Supabase/RLS, Kontrak API/DB)

---

## 1. Ringkasan Eksekutif

**Kesimpulan utama:** Uji cetak kemarin berhasil karena file PDF dikirim langsung ke antrean CUPS (`Brother_DCP_T220_USB`), bukan melalui alur aplikasi penuh. Di level aplikasi (`main` @ `3a41a01`), **alur cetak anggota pasti gagal saat submit**, **panel `/admin` tidak bisa mengoperasikan pesanan anggota maupun aksi pemulihan cetak (`reject_payment`, `reprint`, `reconcile`)**, **navigasi & layout `/admin` patah**, dan **upload >4.5 MB akan ditolak Vercel (HTTP 413)**.

Dari sisi fondasi, kriptografi worker (`credential_hash` + `timingSafeEqual`), cookie tamu (`HttpOnly; SameSite=Strict; Secure`), guard runtime namespace `arsc_printing`, dan halaman publik utama (`/`, `/queue`) sudah baik. Namun terdapat **10 klaster temuan P0**, **10 klaster temuan P1**, dan **5 temuan P2** yang wajib dibereskan sebelum operasional penuh.

```mermaid
flowchart TD
  subgraph Patah_End_to_End["Titik Putus Alur Nyata Saat Ini"]
    M1["Anggota submit di /order"] -->|"1. Upload dokumen -> status=queued"| M2["2. /order paksa upload bukti bayar"]
    M2 -->|"Ditolak 409 INVALID_TRANSITION"| M3["Gagal ke /order-success (tapi dokumen terlanjur dicetak!)"]
    M4["Anggota buka /order-success atau /track"] -->|"Tanpa Bearer JWT & link pakai ARSC-XXXX"| M5["403 FORBIDDEN / 400 INVALID_INPUT"]
    A1["Admin di /admin"] -->|"Klik Pesanan/Rekap/Keluar"| A2["Tidak bereaksi (anchor #hash / onLogout kosong)"]
    A1 -->|"Klik Tolak Bayar / Cetak Ulang"| A3["400 INVALID_INPUT / 409 INVALID_TRANSITION"]
    A1 -->|"Order anggota status=queued"| A4["Tombol serahkan/reprint/reconcile hilang & SQL menolak"]
    U1["Upload PDF 4.5-10 MB"] -->|"Lewat Vercel Serverless Body"| U2["HTTP 413 Payload Too Large"]
  end
```

---

## 2. Bukti Eksekusi Verifikasi (Read-Only)

| Pemeriksaan | Perintah | Hasil | Catatan |
| :--- | :--- | :--- | :--- |
| Typecheck | `npm run typecheck` (`tsc --noEmit`) | **PASS** (exit 0) | Tidak ada error tipe statis |
| Lint | `npm run lint` (`eslint .`) | **PASS** (exit 0) | Tidak ada pelanggaran aturan ESLint |
| Copy Registry | `node scripts/check-copy.mjs` | **PASS** | Cocok `COPY_MANIFEST.json` |
| Token M3 | `node scripts/check-tokens.mjs` | **PASS** | Tidak mendeteksi `lucide-react` / kelas v1 (`text-muted-foreground`) |
| Unit Test App | `bun test tests/` | **36 pass, 4 skip, 0 fail** | 4 tes integrasi Supabase opt-in dilewati |
| Unit Test Worker/CUPS | `node --test worker/worker.test.mjs worker/cups-printer.test.mjs` | **14 pass, 0 fail** | Adapter CUPS & worker lolos uji unit |
| Status Live `arsc-t530` | `ssh -p 2222 arsc@127.0.0.1` | **Tidak dicek** | Listener lokal `127.0.0.1:2222` sedang mati (`Connection refused`); terakhir terverifikasi `enabled`/`active` |
| Katalog Live Supabase & Vercel | — | **Tidak dicek** | Audit murni lokal; wajib jalankan preflight SQL sebelum mutasi DB |
| Visual / Playwright E2E | `scripts/edge-check.mjs` | **Tidak dijalankan** | Memerlukan server lokal aktif (akan dijalankan di fase perbaikan) |

---

## 3. Temuan P0 — Kritis (Bloker Alur Cetak, UI Admin, & Keamanan Ekosistem)

### P0-01. Alur Anggota (Direct Print) Pasti Gagal Saat Submit di `/order`
- **Bukti:** `src/app/order/page.tsx:172-176, 189, 231-259`, `src/app/api/upload/route.ts:14, 41-44`.
- **Akar Masalah:**
  1. Wizard `/order` tetap mewajibkan `proofFile` meski pengguna sudah login sebagai anggota.
  2. Saat submit, `order/page.tsx:231-246` mengunggah `kind='document'` ke `POST /api/upload`. Di `upload/route.ts:41-44`, pesanan anggota langsung di-enqueue via `member_enqueue_order` sehingga `orders.status` berubah menjadi `'queued'`.
  3. Sesaat kemudian, `order/page.tsx:248-259` **selalu** mengunggah `kind='proof'`, yang langsung ditolak `upload/route.ts:14` (`order.status !== 'pending_verification'` -> HTTP `409 INVALID_TRANSITION`).
- **Dampak:** Anggota selalu mendapat pesan error dan gagal masuk ke `/order-success`, sementara dokumennya sudah terlanjur masuk antrean cetak worker.
- **Perbaikan:** Jadikan bukti bayar opsional/terpisah bagi anggota terverifikasi (alur tagihan `amount_due`), dan izinkan unggah bukti bayar susulan untuk order `queued`/`delivered`.

### P0-02. Pelacakan Pesanan Anggota (`/order-success`, `/member`, `/track`) Gagal 403 & 400
- **Bukti:** `src/app/api/orders/route.ts:48-50`, `src/components/OrderSuccessClient.tsx:21-26, 46-54`, `src/app/member/page.tsx:67`, `src/lib/api-security.ts:108-128, 135-137`.
- **Akar Masalah:**
  - `POST /api/orders` tidak menyetel cookie `arsc_order_<id>` untuk anggota (`if (!memberId)`).
  - `OrderSuccessClient.tsx:46-49` memanggil `GET /api/orders?id=<uuid>` tanpa header `Authorization: Bearer <access_token>` -> selalu ditolak `403 FORBIDDEN`.
  - `/member` (`member/page.tsx:67`) menautkan tombol Lacak ke `/track?id=${order.pickupCode}` (`ARSC-XXXX`), padahal `customerAuth` mewajibkan UUID (`400 INVALID_INPUT`).
  - `customerOrder` (`api-security.ts:135-137`) tidak mengembalikan status `print_jobs` terkini, sehingga pelanggan tidak pernah melihat progres worker (`claimed`/`submitted`/`backend_completed`/`failed`).
- **Perbaikan:** Kirim `Authorization: Bearer` dari sesi Supabase aktif di `OrderSuccessClient`, ubah tautan `/member` agar memakai `order.id` (UUID), dan sertakan status ringkas `print_jobs` di respons pelanggan.

### P0-03. Deadlock State Machine SQL & Risiko Duplikasi `ARSC-XXXX` untuk Status `queued`
- **Bukti:** `docs/sql/202611260001_cloud_printing_namespace_bootstrap.sql:212-240, 259-270`, `docs/sql/202611300001_member_direct_print.sql:8-9, 37-72`, `src/app/api/queue/route.ts:8`.
- **Akar Masalah:**
  - **Kolisi `pickup_code`:** Partial unique index `orders_active_pickup` (`:259`) dan trigger `assign_pickup_code()` (`:267`) hanya memeriksa `status IN ('pending_verification','approved')`. Kode `ARSC-XXXX` milik order `'queued'` bisa diterbitkan ulang ke pesanan lain.
  - **Antrean publik buta order anggota:** `/api/queue` (`route.ts:8`) hanya memfilter `.eq('status', 'approved')` -> pesanan anggota yang sedang dicetak tidak terhitung (`count: 0`).
  - **Deadlock pemulihan cetak & pembayaran:** `admin_print_action` (`:212-240`) menolak `reprint`, `reconcile`, dan `cancel` untuk `status = 'queued'`. `member_admin_payment_action` (`:50`) menolak `verify_payment` setelah `delivered`.
- **Perbaikan:** Migrasi SQL manual aditif (via 9-step protocol + preflight) untuk memasukkan `'queued'` ke `orders_active_pickup`, `assign_pickup_code()`, `admin_print_action`, serta mengizinkan `verify_payment` pada `queued` & `delivered`. Ubah `/api/queue` ke `.in('status', ['approved', 'queued'])`.

### P0-04. Pelanggaran Kontrak Payload di `/admin` Mematikan Aksi `reject_payment`, `reprint`, `reconcile`, & `deliver` Anggota
- **Bukti:** `src/app/admin/page.tsx:339-345, 629-636, 761, 961-963, 1058-1061`, `src/lib/print-jobs.ts:81-85`, `docs/PRINT_JOB_CONTRACT.md:120-124`.
- **Akar Masalah:**
  - `reject_payment` (`:961-963`) mengirim `{ reason: ... }`, padahal schema Zod `.strict()` (`print-jobs.ts:81-84`) tidak menerima `reason` -> selalu gagal `400 INVALID_INPUT`.
  - `reprint` (`:1058-1061`) lupa mengirim `acknowledgeDuplicateRisk: true` -> selalu ditolak SQL (`409 INVALID_TRANSITION`).
  - Tidak ada kontrol UI untuk aksi `reconcile` (`needs_reconciliation`).
  - Filter `statusChips` (`:339-345`), `isPendingPayment` (`:629`), `canDeliver` (`:636`), dan tombol `reprint` (`:761`) mengabaikan `order.status === 'queued'`.
- **Perbaikan:** Selaraskan payload Zod + UI (`acknowledgeDuplicateRisk: true`, dukung `reason` secara resmi atau hapus field liar), tambahkan dialog `reconcile`, dan aktifkan filter + aksi untuk `queued`.

### P0-05. Navigasi Sidebar `/admin` Mati (`Pesanan`, `Rekap`, `Perangkat`, `Keluar`) & Layout Terpotong Header
- **Bukti:** `src/components/shell/AdminShell.tsx:16-20, 35-53, 79-85`, `src/components/shell/TopAppBar.tsx:47-51`, `src/app/admin/layout.tsx:4`, `src/app/admin/page.tsx:402, 459, 603`, `src/app/layout.tsx:51-57`.
- **Akar Masalah:**
  - `Pesanan`, `Rekap`, dan `Perangkat` hanya anchor `#hash` di satu halaman; saat `0 pesanan`, halaman tidak bisa di-scroll sehingga klik tidak bereaksi. `id="workers"` malah dipasang di kotak filter pencarian pesanan (`:459`), bukan panel status perangkat/worker.
  - Tombol `Keluar` mati karena `admin/layout.tsx:4` tidak meneruskan `onLogout` ke `AdminShell` dan tidak ada pemanggilan `supabase.auth.signOut()` di `src/app/admin/`.
  - `TopAppBar` menyusut dari `80px` (`md:h-20`) ke `64px` (`h-16`) saat scroll, sementara sidebar memakai `xl:top-20` dengan warna kontras tanpa border header -> terlihat terpotong keras di atas dan muncul celah `16px` saat di-scroll. `Footer` publik juga ikut tampil di bawah `/admin`.
- **Perbaikan:** Ubah navigasi sidebar menjadi pergantian view/tab nyata (`Pesanan`, `Rekap`, `Perangkat`), buat panel `Perangkat` khusus status worker (`brother-dcp-t220`), sambungkan `Keluar` ke `signOut()`, satukan tinggi/border header-sidebar, dan sembunyikan `Footer` publik di `/admin`.

### P0-06. Upload >4.5 MB Pasti Gagal HTTP 413 di Produksi Vercel
- **Bukti:** `src/app/api/upload/route.ts:12, 28`, `src/lib/storage.ts:23, 42-48`, `src/app/order/page.tsx:25, 134`, `docs/DEPLOY_VERCEL.md:21`.
- **Akar Masalah:** `/api/upload` mem-proxy seluruh `multipart/form-data` (batas aplikasi 10 MiB PDF / 5 MiB bukti bayar) melewati Vercel Serverless Function yang memiliki batas keras **4.5 MB**.
- **Perbaikan:** Migrasikan upload ke *signed upload URL* langsung ke bucket privat `arsc_printing_documents`, diikuti verifikasi server-side (magic bytes `%PDF-`, jumlah halaman, ukuran, `SHA-256`) sebelum order di-enqueue/disetujui.

### P0-07. Bypass Guard `/admin` di `middleware.ts` Non-Lokal & Residu Login Demo Hardcoded (`admin123`)
- **Bukti:** `src/lib/supabase/middleware.ts:9`, `src/app/admin/layout.tsx:1-5`, `src/app/admin/login/page.tsx:10-53`.
- **Akar Masalah:** `updateSession()` melakukan bypass (`if (process.env.ARSC_LOCAL_MODE !== 'true') return NextResponse.next()`), sehingga rute `/admin` tidak dilindungi di produksi. Selain itu, `admin/login/page.tsx` masih menyimpan fallback demo hardcoded `admin@arsc-printing.com` / `admin123` via `localStorage` jika env Supabase kosong.
- **Perbaikan:** Hapus total kode demo fallback `admin123`/`localStorage`, aktifkan proteksi sesi + cek `arsc_printing.is_admin()` di server/middleware untuk semua environment.

### P0-08. Bahaya Kolisi Ekosistem di `supabase/migrations/` & `supabase/.temp/` Tidak Masuk `.gitignore`
- **Bukti:** `supabase/migrations/202611180002_private_print_jobs.sql:58-77`, `supabase/migrations/202611300001_member_direct_print.sql:4-23`, `.gitignore:1-55`.
- **Akar Masalah:** `supabase/migrations/` mencampur migrasi lama `public.*` (yang menimpa `public.is_admin()`, mematikan bucket `documents`, dan mencabut grant `public.user_roles`) dengan migrasi baru `arsc_printing.*`. Selain itu, `supabase/.temp/` belum di-ignore di `.gitignore`.
- **Perbaikan:** Tambahkan `supabase/.temp/` ke `.gitignore` dan arsipkan migrasi legacy `public.*` keluar dari `supabase/migrations/`.

### P0-09. Ketidakjujuran Status `backend_completed` & Status Mentah Database di `/member`
- **Bukti:** `src/components/StatusBadge.tsx:24-27`, `src/lib/copy.ts:414`, `src/app/member/page.tsx:66`.
- **Akar Masalah:** `StatusBadge` melabeli `backend_completed` sebagai `'Selesai di Printer (Ambil di Kasir)'` berwarna hijau, melanggar `M3_SPEC.md §0`. `copy.ts:414` masih menulis `'(simulasi)'` secara hardcoded. `/member` menampilkan key mentah DB (`backend_completed`, `pending_verification`) dengan ikon centang hijau untuk semua status.
- **Perbaikan:** Gunakan label jujur yang membedakan status spooler/backend vs konfirmasi fisik kasir, hapus kata `(simulasi)` jika bukan mode simulasi, dan petakan label + ikon status yang akurat di `/member`.

---

## 4. Temuan P1 — Tinggi (Keamanan, Kontrak, UX, & Operasional)

| ID | Temuan | Bukti Kode | Dampak & Rekomendasi |
| :--- | :--- | :--- | :--- |
| **P1-01** | `GRANT SELECT` tabel penuh `arsc_printing.orders` & `print_jobs` ke `authenticated` | `docs/sql/202611260001_...bootstrap.sql:14, 102-104` | Admin JWT bisa bypass API & baca kolom hash/path via PostgREST. Cabut `SELECT` tabel dari `authenticated`, gunakan `service_role` di backend API. |
| **P1-02** | Kebocoran `file_path` & `payment_proof_path` di respons `admin_print_action` | `docs/sql/202611260001_...bootstrap.sql:208, 246`, `src/lib/print-jobs.ts:96` | Path internal Storage terekspos ke browser. Strip kolom path/hash di SQL & proyeksi TypeScript. |
| **P1-03** | `assertOrigin` bergantung pada `VERCEL_URL` | `src/lib/api-security.ts:10-18` | `POST` dari domain publik/alias bisa kena `403` jika `ARSC_APP_ORIGIN` kosong. Wajibkan `ARSC_APP_ORIGIN` eksplisit (fail-closed `503`) & dukung origin Multi-Zones. |
| **P1-04** | Pembatalan order oleh anggota (`POST /api/orders/[id]/cancel`) selalu `403` | `src/app/api/orders/[id]/cancel/route.ts:4`, `src/lib/api-security.ts:120` | `token` bernilai `''` untuk anggota -> gagal cek `capability_hash`. Dukung pembatalan berbasis `member_id` (sebelum diklaim) atau sembunyikan opsi batal dengan pesan jujur. |
| **P1-05** | Mismatch `scale_mode = 'fill'` & `OrderStatus` belum memuat `'queued'` | `src/lib/api-security.ts:132`, `worker/cups-printer.mjs:54`, `src/types/order.ts:2` | API menerima `'fill'` tapi worker CUPS menolak (`BACKEND_FAILED`). Tolak `'fill'` di API sampai didukung, dan tambahkan `'queued'` ke `OrderStatus`. |
| **P1-06** | Risiko DoS `PICKUP_CAPACITY` (10.000 kode) & draft `pending_verification` yatim | `src/app/api/orders/route.ts:23-51`, `src/lib/storage.ts:76-95` | Tidak ada rate limit & draft tanpa bukti bayar tidak pernah kedaluwarsa. Tambahkan rate limit per-IP + auto-cancel draft >24 jam. |
| **P1-07** | `/not-found` masih legacy v1, `/admin` pakai 16 ikon `lucide-react`, `/admin/login` inkonsisten | `src/app/not-found.tsx:5-50`, `src/app/admin/page.tsx:10-27`, `src/app/admin/login/page.tsx:65, 116, 134`, `src/components/StatusBadge.tsx:6-58` | UI terasa belang/aneh. Migrasi `/not-found` ke M3, ganti 16 ikon `lucide-react` ke Phosphor duotone, ganti warna Tailwind mentah `StatusBadge` ke token M3, perbaiki ikon password & redirect `/admin/login`. |
| **P1-08** | Bug status `cancelled` & layout ganda di `/order-success` & `/track`; `/member` tanpa loading state & `amount_due` | `src/components/OrderSuccessClient.tsx:21-25, 135-153, 250-265`, `src/app/track/page.tsx:27, 94-98`, `src/app/member/page.tsx:10, 53-68` | Status `cancelled` menampilkan centang hijau; `/track` punya tombol ganda; `/member` berkedip kosong & menyembunyikan tagihan. Perbaiki state & tampilan. |
| **P1-09** | Timeout CUPS 120 detik terlalu pendek & tidak ada polling/realtime status | `worker/cups-printer.mjs:69`, `/admin`, `/track`, `/order-success`, `/member` | Cetak banyak/warna bisa timeout -> false `needs_reconciliation`; status cetak tidak update tanpa refresh. Naikkan timeout dinamis + tambah polling ringan. |
| **P1-10** | Fallback berbahaya `printerKey \|\| 'fake'` pada reprint admin & dualisme env Supabase | `src/app/admin/page.tsx:1060`, `src/lib/supabase/client.ts:4-7`, `.env.local.example:8-36` | Hapus fallback `'fake'` di reprint, validasi kesamaan origin `NEXT_PUBLIC_SUPABASE_URL` vs `ARSC_LOCAL_SUPABASE_URL`, dan perbarui `.env.local.example`. |

---

## 5. Temuan P2 — Sedang (Otomasi, Kebersihan, & Multi-Zones)

1. **P2-01. Cron Cleanup belum aktif & tidak kompatibel Vercel Cron:** `vercel.json:1-5` belum punya blok `crons`, sementara `/api/cleanup` (`route.ts:6`) dan `/api/cleanup-orphans` (`route.ts:11`) menolak `GET` (`405`).
2. **P2-02. Berkas statis `public/qris-ade.jpg` & komponen mati v1:** `public/qris-ade.jpg` tidak dipakai (produksi memakai `public/qris-arsc.jpeg`), namun ikut terpublikasi publik; `Navbar.tsx`, `QueueWidget.tsx`, dan `NoOrderFound.tsx` masih menyimpan kode v1 mati.
3. **P2-03. Estimasi waktu cetak mengabaikan layout `2-up`/`4-up`:** `src/app/api/upload/route.ts:32` menghitung `pages * copies` alih-alih jumlah lembar fisik `countPrintSheets`.
4. **P2-04. Partial failure `member_enqueue_order` di `/api/upload`:** Jika `NO_WORKER` (503), file sudah terunggah dan order tertinggal di `pending_verification`.
5. **P2-05. Kesiapan `basePath` Multi-Zones (`/app/printing`) & komentar usang:** `next.config.mjs` belum mendukung `basePath` opsional, `admin/login/page.tsx:65` memakai `window.location.href = '/admin'`, dan `src/lib/order-paper.ts:1` masih menyebut `"active Epson queue"`.

---

## 6. Rencana Perbaikan Bertahap (Best Practice)

1. **Wave 1 — Keamanan & Migrasi SQL (Kael + Reno, butuh izin owner sebelum eksekusi SQL produksi):**
   - Tambah `supabase/.temp/` ke `.gitignore`, arsipkan migrasi legacy `public.*` dari `supabase/migrations/`.
   - Siapkan migrasi SQL aditif `arsc_printing` (masukkan `'queued'` ke `orders_active_pickup`, `assign_pickup_code`, `admin_print_action`, `member_admin_payment_action`, strip path dari respons `admin_print_action`, cabut `SELECT` langsung `authenticated`).
   - Aktifkan guard `/admin` di `middleware.ts` & hapus total fallback `admin123`.
2. **Wave 2 — Perbaikan Backend API, Upload >4.5 MB, & Worker (Reno):**
   - Perbaiki alur anggota (`/order` tanpa paksa bukti bayar, `OrderSuccessClient` kirim `Bearer`, `/member` link UUID, `/api/queue` hitung `queued`, dukung cancel anggota).
   - Migrasikan upload ke *signed upload URL* privat + verifikasi server-side agar bebas batas 4.5 MB Vercel.
   - Selaraskan payload `reject_payment`, `reprint` (`acknowledgeDuplicateRisk: true`), `reconcile`, tolak `scale_mode: 'fill'`, perbaiki timeout CUPS & cron cleanup.
3. **Wave 3 — Perombakan UI/UX M3 Expressive + `frontend-master` (Lumi):**
   - Rombak `/admin` (tab nyata `Pesanan / Rekap / Perangkat`, panel status worker `brother-dcp-t220`, tombol `Keluar` berfungsi, header-sidebar menyatu tanpa celah, sembunyikan `Footer` publik, ganti 16 ikon `lucide-react` ke Phosphor duotone).
   - Perbaiki `/member` (label status ramah + ikon akurat + `amount_due` + loading state), `/order-success` & `/track` (status `cancelled`, progres worker, tombol refresh), `/admin/login`, `/not-found`, `StatusBadge`, dan hapus komponen mati v1 + `public/qris-ade.jpg`.
4. **Wave 4 — Verifikasi Menyeluruh & Uji Cetak Fisik (Reno + Lumi + Vero):**
   - Jalankan `typecheck`, `lint`, `check-copy`, `check-tokens`, `edge-check` (`375/768/1280/1440`), seluruh unit test + Playwright E2E, dan 1 uji cetak end-to-end nyata (Tamu & Anggota) di Brother DCP-T220.
