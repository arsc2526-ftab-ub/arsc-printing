# Changelog

All notable changes to this project will be documented in this file.
The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.0.0/).

## [Unreleased]

### Added (2026-12-14 — Full Audit & Remediation)
- Full evidence-based audit report in `docs/FULL_AUDIT_2026-12-13.md`.
- Additive manual SQL draft `docs/sql/202612140001_printing_audit_fixes.sql` & preflight `docs/sql/202612140001_printing_audit_fixes_preflight.sql` for `queued` state machine completeness and `REVOKE SELECT` hardening.
- Private signed upload URL endpoint `POST /api/upload/presign` and server-verified JSON finalization in `POST /api/upload` to bypass Vercel's 4.5 MB body limit safely.
- Real tab navigation (`Pesanan` / `Rekap` / `Perangkat`), honest worker registration panel, `reconcile` dialog, and 15s polling in `/admin`.
- Authenticated `GET` support (`CRON_SECRET`) for `/api/cleanup` & `/api/cleanup-orphans` plus `crons` schedule in `vercel.json`.

### Fixed (2026-12-14 — Full Audit & Remediation)
- Member direct-print submit flow on `/order` (no longer requires proof upload), member tracking on `/order-success` & `/track` (`Authorization: Bearer` + UUID links from `/member`), member order cancellation, and `/api/queue` counting `queued` orders.
- Admin actions `reject_payment` (optional `reason`), `reprint` (`acknowledgeDuplicateRisk: true`, removed `'fake'` fallback), `deliver` for `queued` orders, `Keluar` button (`signOut()`), and unified `TopAppBar`/`AdminShell` layout without header gap or public footer.
- Removed hardcoded `admin123` demo login fallback, enabled `/admin` middleware guard in non-local mode, hardened `assertOrigin` (no `VERCEL_URL` fallback), rejected unsupported `scale_mode: 'fill'`, and increased CUPS completion timeout dynamically.
- Migrated `/not-found` and 16 `/admin` icons to M3 Expressive + Phosphor duotone, fixed honest `backend_completed` copy/badge & `cancelled` UI state, archived legacy `public.*` migrations out of `supabase/migrations/`, ignored `supabase/.temp/`, and deleted dead v1 components + `public/qris-ade.jpg`.

### Added
- Verified ARSC member identity, account-scoped order history, direct job enqueue with payment still pending, and isolated staging E2E coverage. Guest proof/payment/operator approval gate is preserved.
- Namespaced production preflight and guarded rollback SQL for the member feature and fresh Printing namespace.
- Production role-mapping draft for the requested student-email population, plus an evidence-based finalization plan and encrypted-snapshot restore gate.

### Fixed
- Hitung tarif dari jumlah lembar per salinan dan tampilkan pratinjau PDF otomatis setelah orientasi. Benahi navigasi admin, CTA beranda, kontak WhatsApp, dan tombol QRIS.
- Bind hosted Preview to its explicit Supabase project and bundle the PDF parser dependencies for upload.
- Admin document and payment proof buttons now open their private files through the same authorized endpoint.
### Added
- 2026-11-29: Add an inactive systemd template for the Brother worker and require explicit driver options.
- Restored a collapsible customer PDF preview after successful local PDF validation; the preview uses the selected file and displays the A4 print settings.
- CUPS paper-empty reporting (`PAPER_OUT`) with no automatic retry and a visible admin reconciliation instruction; physical E2E now creates a visibly marked synthetic A4 PDF.
- Local CUPS service runner and opt-in Epson E2E test. Physical workers wait for CUPS completion before reporting a completed backend job.
- Optional validated schema/bucket selection for isolated Printing staging, plus a standalone fresh-schema bootstrap draft that preserves shared Supabase objects.
- Opt-in CUPS worker adapter with stable local receipts and conservative crash recovery; added Epson L3210 and future Brother DCP-T220 queue guidance. Fake adapter remains default.

### Changed
- Physical E2E cleanup now removes job events and print-job rows before their parent order, worker, role, and synthetic Auth user; this follows the actual foreign-key dependencies and prevents test fixtures from being left behind.
- Order client lists A4 only; F4 is retained as a commented option for later driver verification. Payment remains per-order QRIS proof and admin verification; no account balance is implemented.
- New orders use A4 while the active Epson driver lacks a verified F4 profile. The order form explains the limitation and the API rejects new F4 orders.
- M3 specification v1.2 chooses Fidelity over TonalSpot: exact academic-blue seed in primaryContainer, measured state overrides and honest MCU2021 fallback provenance; no UI implementation change.
- M3 specification v1.1 switches the brand to academic blue #1E5AA8, preserves distinct semantic status colors and freezes measured interaction-state contrast overrides. UI implementation remains pending.

### Added
- 2026-11-29: Add an inactive systemd template for the Brother worker and require explicit driver options.
- Local CUPS service runner and opt-in Epson E2E test. Physical workers wait for CUPS completion before reporting a completed backend job.
- Physical printer operational runbook for Epson L3210 and Brother DCP-T220, including staging acceptance by role.
- Canonical repository handoff in `docs/AI_HANDOFF_COMPLETE_CONTEXT.md` on `feat/redesign-v2` and entry-point pointer in `AGENTS.md Â§0` (recording `[DEC-019]` shared Supabase Cloud audit & manual QRIS scope).
- Stage0 redesign specification in docs/M3_SPEC.md: generated M3 light/dark tokens, complete component state contracts, responsive page wireframes, motion and final Indonesian copy. This is a review document; the redesign is not implemented yet.
- Phase 4b & 5 Features: Human-friendly 4-character pickup codes (`ARSC-XXXX`), customer self-cancellation with concurrency version locking, administrative search (`q`), status filtering, Asia/Jakarta daily summary metrics, worker management list, and print receipt viewer dialog.
- Phase 4a Visual Redesign: Authentic campus print-service aesthetic adhering to `docs/DESIGN_DIRECTION.md`, WCAG AA contrast compliance, live pricing estimator, and mobile-first responsive 1-column layouts at 375px.
- Local Supabase test stack support on dedicated loopback ports (18480/18432) enforcing 8 relational database invariants.
- Frozen Print Job Protocol v1 (docs/PRINT_JOB_CONTRACT.md) establishing state transitions, claim leases, and fencing.
- Crash-resilient local print worker engine in worker/ (state.mjs, fake-printer.mjs, main.mjs, worker.test.mjs, README.md).
- SQL migrations in supabase/migrations/ for private print jobs, separated worker credentials, and transactional admin actions.
- Hardened worker API routes (/api/worker/claim, /events, /document) and admin actions (/api/admin/orders/[id]/action).
- Security boundary implementation (src/lib/api-security.ts) with 256-bit order capability cookies, CSRF tokens, strict schemas, and worker thread document validation.
- Operational runbook in docs/LOCAL_PRINTING_RUNBOOK.md detailing local execution and crash recovery.
- Fail-closed loopback launcher scripts/local-dev.mjs.
- Test scripts (test, typecheck, worker:fake) in package.json and synthetic fixtures (minimal.pdf, proof.png).
- Gitignore protections for .worker-state/, .worker-tmp/, and worker-receipts/.

### Changed
- New orders use A4 while the active Epson driver lacks a verified F4 profile. The order form explains the limitation and the API rejects new F4 orders.
- Decoupled orders status model from print_jobs antrean status to eliminate ambiguous auto-printing.
- Restricted public order queue (/api/queue) to aggregate totals only, eliminating raw realtime PII leaks.
- Annotated roadmap/unbuilt aspirations in README.md and WHITEPAPER.md.
- Modular logging protocol (logs/ directory with activity, decision, and changelog files).
- Mandatory AGENTS.md guidelines for AI agents and contributors.

### Fixed
- Local Printing staging admin login now targets the isolated Supabase API on port 18490 instead of the stale unrelated tunnel build on 18480; restored preview source is included in the rebuilt staging app. Verified admin Auth and summary API locally.

### [2026-11-26] Fixed local admin access to order files
- Synced/rebuilt the isolated staging app so admin document and proof requests use the current unified `kind` endpoint; verified both private files return successfully.
- Full local gates passed. Physical Epson E2E was submitted but CUPS remains processing with zero counters; job is held for manual reconciliation, with no automatic retry.
### Added
- Added ARSC member sign-in and order history, with direct queue and payment-verification status guidance.
- Admin order cards now distinguish verified members from guests and show payment status.

### Changed
- Contact links now use WhatsApp only; admin navigation hides on operator login and marks the active dashboard section.
- Refined operator login and QRIS actions with the M3 token system and duotone icon language.


