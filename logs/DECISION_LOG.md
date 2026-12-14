# Decision Log (Architecture Decision Records)
### [DEC-030] Offline-Resilient Queue, Stale Lock Recovery, & Honest Worker Telemetry
- **Date**: 2026-12-14
- **Status**: Implemented & verified via E2E simulation (39 app tests + 16 worker tests); awaiting live physical test when `arsc-t530` powers on.
- **Context**: The secretariat print host (`arsc-t530`) can power off or lose campus Wi-Fi unexpectedly. Previously, a stale `worker.lock` after power-off could cause an infinite crash loop on boot, network drops during startup recovery could drop local journals, and UI polling failures could disrupt operator/customer views.
- **Decision**: Auto-clean stale dead-PID `worker.lock` files on boot, add bounded exponential backoff (2.5s-30s) + 15s request timeouts, retain recovery journals on network outage (`deferred_network`), expose honest queue aggregates (`readyJobsCount`, `oldestReadyAt`, `needsReconciliationCount`, `lastActivityAt`) without fake `Online` labels, and preserve loaded UI state during transient polling errors.
- **Affected components**: `worker/state.mjs`, `worker/main.mjs`, `worker/run-cups.mjs`, `src/lib/queue-summary.ts`, `src/app/api/admin/workers/route.ts`, `src/app/api/queue/route.ts`, `src/app/order/page.tsx`, `src/app/admin/page.tsx`, `src/components/OrderSuccessClient.tsx`, `src/app/member/page.tsx`.
### [DEC-029] Signed Private Upload URL for Files >4.5 MB on Vercel
- **Date**: 2026-12-14
- **Status**: Implemented locally; pending deploy & live verification.
- **Context**: Vercel Serverless Functions enforce a hard 4.5 MB request body limit, causing valid 4.5-10 MiB PDFs and >4.5 MB payment proofs to fail with HTTP 413 when proxied through `/api/upload`.
- **Decision**: Add `POST /api/upload/presign` issuing short-lived private signed upload URLs into `arsc_printing_documents` plus JSON finalization in `POST /api/upload` that still verifies magic bytes, page count, size, and SHA-256 server-side before enqueuing/approving.
- **Affected components**: `src/app/api/upload/presign/route.ts`, `src/app/api/upload/route.ts`, `src/lib/storage.ts`.

### [DEC-028] Complete `queued` State Machine & Hardened `arsc_printing` Privileges
- **Date**: 2026-12-14
- **Status**: Drafted in `docs/sql/202612140001_printing_audit_fixes.sql`; pending owner review & manual SQL Editor execution.
- **Context**: Member direct-print orders (`status='queued'`) were omitted from `orders_active_pickup`, `assign_pickup_code()`, `/api/queue`, and `admin_print_action`, causing pickup-code collision risk and deadlocking operator recovery. Direct `SELECT` grants to `authenticated` also bypassed API field redaction.
- **Decision**: Include `'queued'` across active pickup uniqueness, public queue counts, and operator recovery RPCs; allow `verify_payment` on both `queued` and `delivered`; strip storage paths from `admin_print_action`; and `REVOKE SELECT` on `arsc_printing.orders` and `print_jobs` from `authenticated`.
- **Affected components**: `docs/sql/202612140001_printing_audit_fixes.sql`, `src/app/api/queue/route.ts`, `src/lib/print-jobs.ts`.

### [DEC-027] Real Tab Navigation & Non-Local Middleware Guard for `/admin`
- **Date**: 2026-12-14
- **Status**: Implemented locally; passes static checks & unit tests.
- **Context**: `/admin` previously bypassed middleware in non-local mode, kept a hardcoded `admin123` demo login fallback, used non-functional `#hash` anchors, lacked a working `Keluar` handler, and rendered the public footer.
- **Decision**: Enforce session + `arsc_printing.is_admin()` guard in `src/lib/supabase/middleware.ts` across all environments, remove all `admin123` demo fallback code, replace `#hash` anchors with `AdminTabContext` real views (`Pesanan` / `Rekap` / `Perangkat`), wire `Keluar` to `supabase.auth.signOut()`, and hide the public footer on `/admin`.
- **Affected components**: `src/lib/supabase/middleware.ts`, `src/components/shell/AdminShell.tsx`, `src/components/shell/TopAppBar.tsx`, `src/components/shell/Footer.tsx`, `src/app/admin/page.tsx`, `src/app/admin/login/page.tsx`.

### [DEC-027] Printing production student-domain role mapping and recovery gate
- **Date**: 2026-11-30
- **Status**: Role SQL drafted; production database unchanged. Snapshot created; full isolated restore pending.
- **Context**: Owner explicitly requested one named student account as Printing operator and all other `@student.ub.ac.id` accounts as ARSC members. Aggregate production inventory has 30 matching accounts (27 confirmed), with one confirmed exact-match operator target. Production is a shared Supabase project with other ARSC applications.
- **Decision**: Use only namespaced `arsc_printing.user_roles` and `arsc_printing.member_memberships`; include a guarded manual SQL draft with a fixed reviewed inventory count and rollback. Keep Auth confirmation as a sign-in gate. Require encrypted full DB + Storage snapshot and isolated restore proof before production role/schema mutation. Preserve existing shared roles, buckets, and policies.
- **Rationale**: User requested domain-wide membership, while exact count guard prevents applying against drift; schema-scoped changes avoid privilege coupling. Backup correctness requires a successful restore, not only a readable archive.
- **Affected components**: `docs/sql/202611300003_production_student_role_mapping.sql`, rollback, finalization plan and handoff.
- **Evidence boundary**: Query returned aggregate counts only; no email/UUID list exported. Snapshot integrity checks pass, but Docker service could not be started, so full restore is unverified. No production SQL or role write occurred.

### [DEC-026] Isolated verified-member direct queue policy
- **Date**: 2026-11-30
- **Status**: Implemented locally and applied to isolated staging; production pending separate approval.
- **Context**: Verified ARSC members may print before operator approval/payment recording, while guest orders must remain held until proof is verified and an operator approves them.
- **Decision**: Store Printing-owned membership in `arsc_printing.member_memberships`, attach member-owned orders to `auth.users.id`, require confirmed Auth email plus `status='verified'`, and create a ready `print_jobs` entry with order status `queued` while leaving `payment_status='pending'`. Worker claim allows only active verified members for this branch. Admin payment and delivery use separate guarded RPCs. Guest flow and shared `public.*` objects remain unchanged.
- **Rationale**: Preserves member order ownership and payment audit while avoiding shared-schema collisions or a general payment bypass; order/job creation remains idempotent and server-gated.
- **Affected components**: `/api/orders`, `/api/upload`, `/api/member/orders`, admin order/action APIs, `arsc_printing` migration, staging integration test.
- **Evidence boundary**: Staging API + real Supabase Auth/DB/Storage and Node worker passed with a fake printer adapter. Physical CUPS acceptance is unverified because SSH to the print host timed out. No production SQL ran.

### [DEC-025] Explicit HTTPS project binding for hosted Printing
- **Date**: 2026-11-29
- **Status**: Verified in Vercel Preview against arsc-test.
- **Context**: Vercel requires HTTPS and separate staging credentials while the workstation uses loopback.
- **Decision**: Bind server clients to the configured project ref and the dedicated schema and bucket. Validate browser mutation origins and retain the loopback path for local tests.
- **Rationale**: Prevent accidental use of a different Supabase project or shared Printing objects.
- **Affected components**: Supabase clients, admin middleware, API origin guard, and Preview configuration.

### [DEC-024] Brother worker requires explicit CUPS mappings
- Date: 2026-11-29
- Status: Implemented locally, pending hardware verification.
- Context: The current option defaults come from the Epson PPD.
- Decision: Require verified Brother A4 and color mappings and keep worker state on disk across service restarts. The service takes outbound HTTPS origins in private configuration.
- Rationale: Driver-specific options and durable receipts prevent accidental fallback and duplicate submission during recovery.
- Affected components: Physical worker launcher, deployment templates, and runbook.

### [DEC-023] Keep customer payments per order; report paper-out for operator reconciliation
- **Date**: 2026-11-26
- **Status**: Local implementation and website-to-CUPS path verified; physical paper/error-sensor behavior must still be verified on the Epson.
- **Context**: The customer clarified there is no account-credit/balance system. The CUPS adapter also lacked an operator-readable path for an empty-paper reason, and the earlier physical test used a blank PDF fixture.
- **Decision**: Keep the existing manual QRIS-per-order payment and admin verification model; do not add account balances. Expose only A4 in the client, keep the F4 token commented for a later verified driver, and report CUPS media-empty status as `PAPER_OUT` leading to `needs_reconciliation`, never automatic resubmission. Make physical E2E use a visible, synthetic marked PDF.
- **Rationale**: Matches current product behavior, prevents blank test evidence, and avoids duplicates/partial-page confusion after a media fault.
- **Affected**: Order form, CUPS adapter/worker error schema, admin receipt, copy registry, E2E test, and runbook. No Cloud schema or production deployment change.

### [DEC-022] Make Printing schema and Storage bucket configurable
- **Date**: 2026-11-26
- **Status**: Local implementation and SQL draft only; staging/production use not approved or verified.
- **Context**: Read-only Cloud audit found shared objects that the original Printing migrations must not alter. Backend Supabase clients previously defaulted to the shared `public` schema and `documents` bucket.
- **Decision**: Allow an explicit validated `ARSC_DB_SCHEMA` and `ARSC_STORAGE_BUCKET`, retaining current defaults for local compatibility. Prepare a standalone fresh-schema SQL draft using `arsc_printing` and a separate private `arsc_printing_documents` bucket. Keep the loopback-only URL guard unchanged.
- **Rationale**: Enables an isolated staging trial without taking ownership of shared roles, helper functions, or Storage policies. Configurability alone does not make the Cloud API reachable or prove RLS/role correctness.
- **Affected**: Supabase service/middleware clients, upload/download/cleanup bucket calls, `docs/sql/`, and handoff. No SQL executed, Cloud config changed, or deployment performed.

### [DEC-021] Isolate Printing objects before shared Supabase Cloud rollout
- **Date**: 2026-11-25
- **Status**: Required design direction; implementation and owner approval pending.
- **Context**: Read-only catalog audit of active shared project `arsc` found existing `public.user_roles`, an existing `public.is_admin()` without explicit `search_path` configuration, and a public `documents` bucket with broad policies. Printing tables were absent. Current migration `202611180002_private_print_jobs.sql` drops policies on `user_roles`, replaces `is_admin()`, and changes `documents` bucket privacy/policies.
- **Decision**: Do not apply current migrations to shared Cloud. Redesign Printing to use product-owned namespaced tables, an explicit Printing admin mapping/helper, and a dedicated private Storage bucket. Preserve all shared roles, helper functions, buckets, and policies. Apply only after collision review, staging verification, backup/rollback proof, and explicit owner approval.
- **Rationale**: Existing objects belong to other products; modifying their policies or function behavior could break authorization or expose files. Missing Printing tables do not imply an empty or isolated project.
- **Affected**: `supabase/migrations/202611180001..0003`, backend queries/RPCs, Storage configuration, and role tests. No remote mutation was performed.

### [DEC-020] Explicit opt-in CUPS adapter with fail-closed printer settings
- **Date**: 2026-11-25
- **Status**: Accepted for local implementation; production activation blocked by schema/deployment gates.
- **Context**: Physical printing needs a CUPS adapter while preserving frozen print protocol v1, fake simulation default, and no-automatic-duplicate recovery behavior.
- **Decision**: Add opt-in CUPS selected only by `PRINTER_BACKEND=cups` and exact `CUPS_QUEUE`; persist accepted CUPS receipts atomically; reject unsupported `fill` scaling before submission. Fake remains the default. DCP-T220 is a future queue only until device and driver are verified.
- **Rationale**: CUPS acceptance is not physical proof. A crash after submission but before receipt persistence must go to reconciliation, never reprint automatically. Unsupported settings must not be silently ignored.
- **Affected**: `worker/cups-printer.mjs`, worker tests and runbook. No SQL, production service or device queue changed.

### [DEC-001] Adoption of Modular Logging Protocol
- **Date**: 2026-09-16
- **Status**: Accepted
- **Context**: Standardizing change tracking, observability, and auditability across all managed projects for AI agents and human contributors.
- **Decision**: Mandate logs/ACTIVITY_LOG.md, logs/DECISION_LOG.md, and logs/CHANGELOG.md updates across all repositories.
- **Consequences**: Consistent history, reduced context loss during multi-agent handoffs.

### [DEC-002] Separation of Order Lifecycle and Print Job State Model
- **Date**: 2026-11-18
- **Status**: Accepted
- **Context**: The existing snapshot conflated customer order status with physical print completion (completed badge).
- **Decision**: Decouple orders.status (pending_verification, approved, delivered, cancelled) from print_jobs.status (ready, claimed, submitted, backend_completed, failed, needs_reconciliation).
- **Consequences**: No order can auto-print without explicit admin approval. backend_completed reflects printer backend status only, while delivered requires physical handoff.

### [DEC-003] Pre-Submit Intent Journaling as Idempotency Boundary
- **Date**: 2026-11-18
- **Status**: Accepted
- **Context**: Network dropouts or worker crashes during or immediately following submission to a print backend can cause duplicate physical prints if retried blindly.
- **Decision**: Worker must write an atomic journal to disk with fsync and notify the backend (submission_started) BEFORE handing bytes to the printer adapter. Any ambiguous failure directs the job to needs_reconciliation, strictly prohibiting automated resubmission.
- **Consequences**: Completely eliminates accidental multiple physical prints from automated retry loops.

### [DEC-004] Zero-Dependency Fake Printer Adapter for Local-First Development
- **Date**: 2026-11-18
- **Status**: Accepted
- **Context**: Hardware print server (HP t530), CUPS, and physical printers are not attached to developer workstations.
- **Decision**: Provide a native Node.js ESM FakePrinterAdapter that records receipts on disk indexed by stable job UUID.
- **Consequences**: The full end-to-end lifecycle can be deterministically tested offline without hardware.

### [DEC-005] Fail-Closed Loopback Enforcement for Local Environment
- **Date**: 2026-11-18
- **Status**: Accepted
- **Context**: Risk of test operations or development runs accidentally pointing to production Supabase or Vercel databases.
- **Decision**: Require ARSC_LOCAL_MODE=true and enforce that ARSC_LOCAL_SUPABASE_URL resolves strictly to loopback (127.0.0.1, localhost, ::1). Reject non-loopback endpoints with HTTP 503 / process exit.
- **Consequences**: Zero accidental data leaks or remote database mutations during local development.

### [DEC-006] Prohibition of Automatic Legacy Order Enqueueing
- **Date**: 2026-11-18
- **Status**: Accepted
- **Context**: Existing database rows lack verifiable provenance or verified payment records.
- **Decision**: Migration marks legacy rows as legacy_review_required and explicitly omits backfill INSERT into print_jobs.
- **Consequences**: Prevents historical or stale orders from suddenly flooding print workers upon migration deployment.

### [DEC-007] Idempotency-Key as Secret Receipt (Unit A)
- **Date**: 2026-11-18
- **Status**: Accepted
- **Context**: Customer orders require deduplication against network retries without exposing authentication secrets or tracking tokens to log scrapers.
- **Decision**: The Idempotency-Key UUID serves as a secret receipt header; it must be strictly parsed and never recorded in server or application logs.
- **Consequences**: Safe request replay for clients without credential or receipt leakage.

### [DEC-008] Worker Thread and Budget Isolation for Document Parsing (Unit A)
- **Date**: 2026-11-18
- **Status**: Accepted
- **Context**: Parsing untrusted PDF and image files in Node.js can cause server hangs or memory exhaustion.
- **Decision**: Isolate document and image parsing within local worker threads with an explicit 5-second deadline and 128MiB V8 heap budget, completely avoiding shell execution or external CDN converters.
- **Consequences**: Defends backend API runtime against resource abuse, zip bombs, and corrupted file decompression attacks.

### [DEC-009] Referenced-Expired Only Storage Retention (Unit A)
- **Date**: 2026-11-18
- **Status**: Accepted
- **Context**: Automated background sweeps of storage buckets risk deleting active customer files if database and bucket states drift.
- **Decision**: Storage retention cleanup via POST /api/cleanup-orphans operates strictly on expired, terminal orders (delivered or cancelled) referenced in the database, with orphan root-bucket sweeping explicitly disabled (`orphanSweep=disabled`).
- **Consequences**: Completely avoids accidental file loss from unsynchronized bucket sweeps; manifest-based sweeps and abandoned drafts remain future proposals.

### [DEC-010] Proposed Status for API Rate Limiting and Draft Manifests (Unit A)
- **Date**: 2026-11-18
- **Status**: Accepted
- **Context**: Rate limiting and abandoned upload draft sweeps require distributed state (e.g. Redis or database tables) not yet provisioned in the local environment.
- **Decision**: Keep rate limiting and upload draft manifests in proposed status until infrastructure dependencies are formally established.
- **Consequences**: Prevents fragile or partially implemented in-memory rate limiters from giving a false sense of security.

### [DEC-011] Release Gate Dependency on Local Postgres / RLS Verification (Unit A / Unit D)
- **Date**: 2026-11-18
- **Status**: Accepted
- **Context**: All Unit A/B/C/D tests currently execute against local mocks, synthetic fixtures, and in-memory databases.
- **Decision**: Formally label database migrations, RLS security policies, and PostgreSQL SKIP LOCKED concurrency as unproven (`[U]`) release gates until Docker Desktop and Supabase CLI are authorized and provisioned for local testing.
- **Consequences**: Production deployment remains gated until real database integration and permission verification can be proven.

### [DEC-012] Persistent Supabase on Loopback Ports for Physical Test Harness (Atlas Phase 3b)
- **Date**: 2026-11-18
- **Status**: Accepted
- **Context**: Local testing required real PostgreSQL/PostgREST semantics without risking default port collisions or remote cloud communication.
- **Decision**: Deploy Supabase on local HP t530 storage using bound loopback ports 18480 (Kong/REST) and 18432 (PostgreSQL), and configure CSRF validation to accept both loopback Host and Origin headers.
- **Consequences**: Deterministic database testing with complete network isolation from remote networks.

### [DEC-013] Four-Character Non-Sequential Pickup Code (Atlas Phase 4b)
- **Date**: 2026-11-18
- **Status**: Accepted
- **Context**: Customers need an easy-to-read identifier for campus counter pickup without exposing sequential volume numbers or UUID complexities.
- **Decision**: Generate pickup codes conforming to `ARSC-[A-Z0-9]{4}` with exclusions for ambiguous characters (0/O, 1/I) and database uniqueness constraint.
- **Consequences**: Human-friendly pickup verification that prevents enumeration attacks.

### [DEC-014] Pre-Approval Customer Cancellation with Concurrency Lock (Atlas Phase 4b)
- **Date**: 2026-11-18
- **Status**: Accepted
- **Context**: Customers should be permitted to cancel accidental submissions prior to operator payment verification, but must not cancel after staff approval.
- **Decision**: Permit cancellation only when status is `pending_verification`, requiring client to submit `expectedVersion` and valid capability CSRF token.
- **Consequences**: Eliminates race conditions between administrative approval and customer cancellation.

### [DEC-015] Mobile-First Responsive Breakpoint Architecture (Kiro Phase 4a/5)
- **Date**: 2026-11-18
- **Status**: Accepted
- **Context**: Audit demonstrated horizontal layout overflow and badge clipping on narrow mobile viewports (375px).
- **Decision**: Enforce 1-column layout at 375px mobile viewport, transitioning to multi-column grids only at `sm` (640px) and `lg` (1024px) breakpoints. Shorten progress indicators to concise labels.
- **Consequences**: Zero horizontal scroll overflow across all public mobile and desktop screens.

### [DEC-016] Full Material 3 Expressive UI contract before implementation
- **Date**: 2026-11-18
- **Status**: User direction accepted; detailed specification pending Soren review.
- **Context**: The prototype needs a coherent design language and a precise handoff, without changing print protocol truth.
- **Decision**: docs/M3_SPEC.md freezes generated light/dark role colors, typography, shape/elevation, web-tuned springs, complete states, responsive page layouts and Indonesian copy. Use TonalSpot spec2025 to retain the ARSC green seed, independently of Expressive component/motion language. No runtime color utility. Framer Motion only, Phosphor duotone, sonner, existing Tailwind3/Radix.
- **Rationale**: Explicit values prevent creative drift. Operational UI prioritizes tasks; expressive moments are scoped. Customer progress never invents job data absent from the API, and fake-printer simulation must be labeled.
- **Affected**: Future UI/components/layout/copy registry only; API/database/worker contracts remain unchanged. Alternative generic theme rotation and a full framework migration were rejected.

### [DEC-017] Academic-blue brand with independent semantic status colors
- **Date**: 2026-11-18
- **Status**: Accepted user color choice; implementation pending Stage1.
- **Decision**: Replace seed #1B5E3C with #1E5AA8, keeping MCU0.4.0 TonalSpot2025 generation. Success uses explicit green roles, warning amber/yellow and error generated red. App mark tile uses new primaryContainer; existing logo artwork is not recolored.
- **Rationale**: Brand blue must not erase recognizable status meaning. Measured interaction composites require fixed per-pair alpha overrides and no stacked ripple/state layers to preserve contrast.
- **Affected**: M3_SPEC Â§0/1/2/2.1/2.2/3.1/5/6.3/8/10. No runtime code changed.

### [DEC-018] Fidelity supersedes TonalSpot for academic-blue brand
- **Date**: 2026-11-18
- **Status**: Accepted palette-review direction; pending Stage1 visual implementation.
- **Decision**: Use MCU0.4.0 SchemeFidelity with seed #1E5AA8. Request2025 but record official actual2021 fallback; Content also falls back. Retain independent success/warning tokens and fixed contrast-safe state overrides.
- **Rationale**: Fidelity preserves the seed exactly in primaryContainer, unlike TonalSpot's pastel container. Primary is deliberately darker for contrast, so its scalar CAM16 distance is not lower than TonalSpot; no false proximity claim. Content has identical primary/container but purple tertiary; Fidelity warm complementary tertiary selected.
- **Evidence**: Three-scheme comparison and450 state/pair measurements; Fidelity text4.54:1/control3.54:1 minimum. No runtime dependency or protocol changes.

## 2026-11-18 â€” M3 Expressive Redesign Decisions (Stages 0â€“5)
- **Palette**: Blue seed `#1E5AA8`; green reserved strictly for success status.
- **Honesty & Simulation**: Enabled workers are never labeled "Online"; `NEXT_PUBLIC_ARSC_SIMULATION=true` displays explicit simulation disclosure on admin actions, receipt, and customer status pages.
- **Technical Terms**: Raw event keys (`approve`, `claim`, `submission_started`, `submitted`, `backend_completed`) are mapped to human Indonesian labels via `COPY_RECEIPT_EVENTS` with `Pembaruan status` fallback.
- **E2E Execution**: Dev server + E2E scripts are executed in a single command to avoid background server termination on this host.

### [DEC-019] Production Deployment Architecture & Canonical Handoff Authority
- **Date**: 2026-11-25
- **Status**: Accepted
- **Context**: Active development on `feat/redesign-v2` spans print pipeline security, SQL migrations, a local worker, and M3 Expressive UI, while `main` still holds the legacy MVP. Maintainers and AI agents need one authoritative project handoff and explicit production deployment guardrails.
- **Decision**:
  1. Establish `docs/AI_HANDOFF_COMPLETE_CONTEXT.md` on `feat/redesign-v2` (linked from `AGENTS.md Â§0`) as the canonical entry point for ARSC Printing, aligned with sibling ARSC repositories.
  2. Document confirmed production decisions: production targets Vercel + **Supabase Cloud** (Option A, not the t530 stack); payments remain manual QRIS + proof verification with Midtrans deferred to a later phase.
  3. Mandate a read-only collision audit across all apps sharing the Supabase Cloud project (`halo-psdm`, `Rapor-ARSC-2025-2026`, `arsc-leaderboard`, `arsc-supabase-audit`) covering `orders`, `user_roles`, `is_admin()`, `documents`, and `storage.objects` policies before applying any migration, sequenced after initial Vercel deployment setup.
  4. Keep `main` (`28845fc`) untouched until explicit merge approval.
- **Rationale**: Prevents accidental cloud schema/RLS collisions across shared ARSC apps, keeps local loopback simulation safe, and eliminates context fragmentation for future sessions.
- **Affected**: `docs/AI_HANDOFF_COMPLETE_CONTEXT.md`, `AGENTS.md`, `logs/*`; no runtime application, API, or database code modified.

### [DEC-020] Production Release Approval, Main Merge, and `@student.ub.ac.id` Member Policy
- **Date**: 2026-11-30
- **Status**: Approved by owner
- **Decision**:
  1. Merge `feat/redesign-v2` into `main` and deploy `arsc-printing` to Vercel Production targeting shared Supabase Cloud (`jyznguhencjwtzupxjjk`, schema `arsc_printing`, bucket `arsc_printing_documents`).
  2. Assign `adesur@student.ub.ac.id` as Printing operator (`arsc_printing.user_roles = admin`) and all `@student.ub.ac.id` accounts in `auth.users` as verified ARSC members (`arsc_printing.member_memberships`), without modifying `public.user_roles`, `public.is_admin()`, or shared `documents` storage policies.
  3. Require a full encrypted PostgreSQL snapshot prior to production SQL execution, and defer physical CUPS print verification until `t530-arsc` is powered on.


