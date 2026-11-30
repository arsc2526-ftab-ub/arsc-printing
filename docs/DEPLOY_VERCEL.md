# Deploy ARSC Printing ke Vercel

Build memakai `bun run build`. Untuk pengujian gunakan proyek Vercel `arsc2526/arsc-printing` pada environment Preview dan proyek Supabase `arsc-test`.

## Konfigurasi Preview

| Nama variabel | Isi atau fungsi |
| --- | --- |
| `ARSC_SUPABASE_PROJECT_REF` | Referensi proyek staging yang disetujui |
| `ARSC_LOCAL_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_URL` | Origin HTTPS proyek staging yang sama |
| `ARSC_LOCAL_SUPABASE_ANON_KEY`, `NEXT_PUBLIC_SUPABASE_ANON_KEY` | Publishable key staging |
| `ARSC_LOCAL_SUPABASE_SERVICE_ROLE_KEY` | Service-role key staging, simpan sebagai Secret |
| `ARSC_LOCAL_CAPABILITY_SECRET`, `ARSC_LOCAL_CRON_SECRET` | Dua rahasia acak yang terpisah, simpan sebagai Secret |
| `ARSC_DB_SCHEMA`, `ARSC_STORAGE_BUCKET` | `arsc_printing` dan `arsc_printing_documents` |
| `NEXT_PUBLIC_ARSC_SIMULATION` | `true` untuk Preview simulasi |

Mode HTTPS memvalidasi origin Supabase terhadap referensi proyek, skema, dan bucket. Validasi permintaan browser memakai `VERCEL_URL` atau `ARSC_APP_ORIGIN` yang eksplisit. Gunakan URL deployment untuk pengujian. Mode workstation tetap menggunakan `ARSC_LOCAL_MODE=true` dan HTTP loopback.

Terapkan bootstrap staging yang ditinjau, lalu tambahkan `arsc_printing` pada skema Data API. Uji Auth, order, unggah dokumen privat, admin, dan worker simulasi. Verifikasi data sintetis dibersihkan setelah tes. Perlindungan Vercel tetap berlaku. Jangan simpan atau menaruh kunci di Git atau chat.

Unggah saat ini masih melewati fungsi Vercel dan dibatasi oleh ukuran payload platform. Pengujian berkas kecil tidak membuktikan dukungan batas PDF dan bukti bayar yang ditampilkan aplikasi. Unggah privat langsung dan verifikasi ukuran/integritas tetap diperlukan sebelum produksi.
