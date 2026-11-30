# Rencana finalisasi ARSC Printing production

Tanggal evidence: 2026-11-30 (WIB). Ini rencana/runbook, bukan persetujuan eksekusi SQL/deploy atau bukti snapshot sudah tersedia.

## Status berbasis evidence

- **Production Supabase**: project `arsc` (`jyznguhencjwtzupxjjk`) berstatus `ACTIVE_HEALTHY` saat read-only audit. `arsc_printing` belum ada; tabel Printing lama `public.orders`, `public.print_jobs`, `public.print_workers` tidak ada. `public.user_roles` dan `public.is_admin()` sudah dipakai bersama. Bucket `documents` ada dan `public=true`; 15 policy `storage.objects` melayani beberapa aplikasi.
- **Batas audit**: audit hanya membaca metadata/catalog. Tidak membaca daftar Auth users, email, tabel/row bisnis, isi Storage, backup provider, PITR/WAL, atau Vercel Production config. Jadi daftar akun, ownership, dan keberadaan backup yang bisa dipulihkan belum diketahui.
- **Inventory identitas minimal (2026-11-30)**: query agregat read-only `auth.users` menemukan 30 akun dengan email domain `@student.ub.ac.id`, 27 email confirmed; exact-match `adesur@student.ub.ac.id` ada satu akun. Email/UUID lain tidak disalin ke log. User menyetujui seluruh 30 email domain untuk membership Printing; tiga akun yang belum confirmed akan tetap tidak bisa login sampai verifikasi Auth selesai.
- **Snapshot saat ini (2026-11-30)**: dibuat di `E:\OpenBot\Backups\arsc-production-20261130T061759Z\`. Terdiri dari custom-format full-database dump, globals/role metadata tanpa password role, dan Storage archive untuk 42 object (19,905,722 bytes); seluruh artefak dienkripsi AES-256-CBC/PBKDF2 dengan key Vault terpisah, manifest memiliki SHA-256 + HMAC. Uji dekripsi, `pg_restore --list` (77 table-data entries), uji ZIP, dan checksum ukuran/SHA semua 42 object lulus. **Belum full restore-tested**, jadi backup belum memenuhi acceptance gate.
- **Restore blocker**: Docker Desktop service saat ini stopped; start ditolak Windows (`Cannot open service`). Belum ada lingkungan Supabase-compatible isolated untuk restore penuh. Jangan lanjut perubahan Production sebelum operator menyalakan/menyediakan runtime restore yang terisolasi dan restore/check counts lulus.
- **Staging/app**: catatan closeout 2026-11-30 menyebut fitur lulus staging dan Vercel Preview. Belum ada production schema, deployment, worker registration, atau cetak fisik untuk fitur ini. Printer sedang dimatikan oleh operator; ini menghentikan uji fisik sampai dinyalakan, bukan penyebab mengubah hasil audit.
- **Git**: perubahan `feat/redesign-v2` belum di-commit/push. Release perlu artifact/SHA yang disetujui.

## Keputusan role yang diminta

Target policy: `adesur@student.ub.ac.id` menjadi operator Printing; akun Auth lain yang ada menjadi anggota ARSC terverifikasi. Gunakan hanya `arsc_printing.user_roles` dan `arsc_printing.member_memberships`; jangan ubah shared `public.user_roles` atau `public.is_admin()`.

Sebelum mutasi, ambil inventaris Auth minimal dari production melalui mekanisme admin yang disetujui, tampilkan email + UUID saja kepada pemilik untuk konfirmasi, dan jangan salin daftar mentah ke log/repo. Pastikan email operator exact-match dan terdaftar. Minta pemilik mengesahkan bahwa akun lain memang anggota, bukan service/test/maintainer. Jangan otomatis menganggap setiap Auth user anggota hanya karena akun ada. Untuk akun yang dikonfirmasi:

1. Hanya UUID `adesur@student.ub.ac.id` menerima `admin` pada `arsc_printing.user_roles`.
2. Akun lain yang dikonfirmasi menerima `customer` serta membership `verified`; buat status verified hanya berdasarkan sumber keanggotaan yang disepakati.
3. Jangan hapus/ubah role aplikasi lain, turunkan akun production lain, menyalin password, atau menetapkan password. Operator memakai recovery resmi; aktifkan MFA bila tersedia.
4. Siapkan SQL idempotent dengan UUID eksplisit, validasi exact email, dry-run counts, audit tanpa token/session, dan rollback yang hanya mencabut mapping Printing yang dibuat oleh rilis ini.

Jika email operator tidak ada, duplikat, atau belum confirmed, atau akun lain belum diklasifikasi, hentikan role provisioning sampai owner menyelesaikan identitasnya.

## Rencana full snapshot dan restore proof

Snapshot mencakup PostgreSQL dan Storage secara terpisah. Jangan nyatakan selesai sebelum artefak aktual dibuat, checksum diverifikasi, dienkripsi, dan restore diuji.

1. **Konfirmasi backup source/retensi**: melalui Supabase Dashboard/owner, catat project ref, backup/PITR tersedia, timestamp restore point, retensi, owner, dan batas pemulihan. Audit schema sebelumnya tidak membuktikan hal ini.
2. **Database**: ambil full logical dump (schema + data, dan grants/role metadata sejauh dapat diekspor) melalui metode yang didukung plan. Jika memakai provider backup/PITR, ekspor metadata restore point juga. Simpan di lokasi backup organisasi terenkripsi dengan akses terbatas, bukan repo/Shared. Credential tidak boleh masuk manifest.
3. **Storage**: inventaris metadata object (bucket, path, size, checksum, timestamp, content type) tanpa menampilkan path sensitif di chat. Unduh semua object dan cocokkan SHA-256/ukuran terhadap inventaris. Cakup `documents` dan semua bucket app lain. Jaga ACL dan retensi.
4. **Enkripsi & integritas**: enkripsi snapshot dengan kunci terpisah di Vault/KMS; buat manifest berisi waktu, sumber, checksum, jumlah byte/object, hitungan row per schema/table, operator, retensi, dan instruksi restore. Jangan masukkan isi row/email.
5. **Restore test**: restore DB ke lingkungan isolasi kosong yang tidak tersambung ke user/worker production. Restore Storage ke bucket isolated private. Cocokkan counts/checksum, validasi schema/migrasi, lalu jalankan smoke read-only Halo, Leaderboard, Rapor, Printing. Jangan kirim notifikasi atau cetak.
6. **Gate**: jika DB+Storage tidak lengkap, checksum berbeda, atau restore gagal/belum diuji, rollout berhenti. Jangan menimpa snapshot terdahulu; retensi/penghapusan perlu arahan owner.

Lokasi usulan (belum dibuat): `E:\OpenBot\Shared\production-backups\arsc\<UTC timestamp>\`, ACL owner/backup operators saja. Sebelum membuat snapshot, owner perlu mengesahkan lokasi, kapasitas, retensi, dan pemegang kunci.

## Urutan rilis production

### Gate 0 — Source dan artifact

- Vero/Lumi review integrasi UI/backend, secret scan, logs/handoff, staging & Preview. Jalankan typecheck, lint, unit, build, integration, role-specific smoke. Catatan Preview ada, tapi belum ada SHA production yang dipin.
- Dapatkan approval terpisah untuk `commit/push`/merge dan pilih target release branch. Pin SHA; SQL dan environment harus mengacu pada SHA tersebut.

### Gate 1 — Snapshot dan restore proof

- Selesaikan full snapshot DB + Storage di atas. Owner menerima restore point dan restore isolated yang lulus. Catat checksum, waktu, lokasi, retensi, operator dan evidence teredaksi.

### Gate 2 — Fresh read-only preflight

- Jalankan ulang `docs/sql/202611300001_member_print_preflight.sql` dan audit kolisi tepat sebelum rilis dengan ref `jyznguhencjwtzupxjjk` terkunci. Bandingkan `public.orders`, `user_roles`, `is_admin()`, bucket/policies, grants, schema `arsc_printing`, exposed schemas, serta dependensi app.
- Jika fingerprint berubah dari audit 2026-11-30, hentikan dan minta review pemilik objek terkait.
- Jangan mengubah bucket `documents` atau 15 policy existing. Pastikan bucket Printing terpisah dan private.

### Gate 3 — Konfirmasi akun dan role mapping

- Ambil exact-match account inventory minimal; pemilik mengonfirmasi email/UUID operator serta siapa dari sisa akun yang anggota.
- Dry-run SQL menunjukkan hanya target terverifikasi; review operator kedua. Semua assignment tetap namespaced Printing.

### Gate 4 — Apply manual SQL, satu stage pada satu waktu

Urutan draft:
1. `202611260001_cloud_printing_namespace_bootstrap.sql` — schema dan bucket Storage Printing.
2. `202611300001_member_direct_print.sql` — membership dan enqueue anggota.
3. `202611300002_member_admin_deliver.sql` — aksi delivery operator.
4. `202611300003_production_student_role_mapping.sql` — exact inventory guard untuk 1 operator + 29 akun mahasiswa; rollback counterpart tersedia.

Verifikasi banner project ref di Supabase SQL Editor sebelum tiap stage. **Jangan `supabase db push`**. Jangan ubah `public.user_roles`, `public.is_admin()`, `documents` atau policy `storage.objects` bersama. Expose `arsc_printing` di Data API bila diperlukan oleh runtime, lalu verifikasi RLS/grants. Catat hasil setiap tahap.

### Gate 5 — Env, deployment, post-verification

- Siapkan Vercel Production dengan URL/key yang terikat ref production, `ARSC_DB_SCHEMA=arsc_printing`, `ARSC_STORAGE_BUCKET=arsc_printing_documents`, HTTPS-only, `NEXT_PUBLIC_ARSC_SIMULATION=false`; service-role hanya server-side. Verifikasi Vercel project/alias.
- Deploy SHA yang disetujui. Validasi schema/RPC/RLS, bucket private, signed URL 60 detik, shared objects/policies tidak berubah.
- Smoke operator target dan akun anggota sintetis khusus production. Buat record uji terlabel: anggota queued dengan payment pending; guest tertahan; akses silang tertolak; file privat. Tidak melakukan tes destruktif otomatis pada data production. Cleanup hanya record yang dibuat tes, setelah tidak ada job aktif dan retensi disetujui.
- Jangan cetak saat printer mati. Setelah owner menyalakan dan memeriksa kertas/antrian, jalankan satu dokumen bertanda production smoke, cocokkan receipt CUPS dan keluaran fisik. Jangan retry pada status ambigu. Uji pause/reconcile/reboot/network recovery secara terkontrol.
- Lakukan smoke health/contract read-only pada Halo, Leaderboard, Rapor; jangan jalankan mutasi app lain.

### Gate 6 — Closeout atau rollback

- Rekam SHA, SQL checksum, snapshot/restore evidence, pre/post counts, env names tanpa values rahasia, role counts, smoke results, CUPS proof atau printer mati, deviasi, operator dan rollback status.
- Jika preflight/RLS/privacy/smoke gagal, stop. Rollback hanya stage terkait dan hanya bila guards membuktikan tidak ada data baru yang harus disimpan. Jangan drop schema berisi order/file/member data. Restore penuh hanya lewat incident plan dan arahan owner.

## Fakta dan hal yang belum terbukti

**Terverifikasi**: project/ref/status dan metadata catalog pada 2026-11-30; `arsc_printing` absent saat itu; shared role/helper dan public `documents` bucket ada; query agregat domain Auth (30 akun, 27 confirmed, target exact-match tunggal); encrypted database/role metadata + 42-object Storage snapshot dibuat dan integritas dasar lulus; staging/Preview lulus menurut closeout; operator melaporkan printer sedang dimatikan.

**Belum diverifikasi/tidak dilakukan**: full restore test; keanggotaan selain domain yang disetujui; role mapping SQL; Production env/deploy; cetak fisik fitur ini; post-deploy production smoke. Jangan klaim backup accepted sebelum restore lulus atau fitur live sebelum Gate 5 dan closeout.
