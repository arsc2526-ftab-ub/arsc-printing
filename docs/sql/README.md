# Printing Cloud bootstrap draft

`202611260001_cloud_printing_namespace_bootstrap.sql` is a **review draft**, not a migration that has been applied. It consolidates the local baseline/job/service SQL into a fresh `arsc_printing` schema and dedicated private `arsc_printing_documents` bucket. It intentionally does not alter the shared `public.user_roles`, `public.is_admin()`, or `documents` bucket.

The web/backend client supports `ARSC_DB_SCHEMA=arsc_printing`, `ARSC_STORAGE_BUCKET=arsc_printing_documents`, and a project-ref-bound HTTPS Supabase URL; defaults remain `public` and `documents` for the isolated legacy local test stack.

## Manual execution package

Production was checked read-only on 2026-11-30. The schema is absent there; `public.user_roles`, `public.is_admin()`, and the public shared `documents` bucket already exist. See `20261130_production_readonly_preflight.md` and rerun `202611300001_member_print_preflight.sql` immediately before any future production approval.

For a future, separately approved manual rollout, use this exact sequence in SQL Editor: (1) inspect the preflight and prove backup/restore; (2) review and apply `202611260001_cloud_printing_namespace_bootstrap.sql` to a fresh namespace; (3) apply `202611300001_member_direct_print.sql`; (4) apply `202611300002_member_admin_deliver.sql`; (5) expose the schema through Supabase Data API and configure the dedicated bucket. Then run isolated auth, RLS, upload, guest/member order, payment, worker, and restore tests. The member migration is additive to the namespaced base and intentionally does not alter shared `public.*` objects or `documents` policies.

Rollback in reverse order only after reviewing its guards: `202611300001_member_direct_print_rollback.sql` removes the member feature only when no member rows/orders/jobs remain; `202611260001_cloud_printing_namespace_rollback.sql` drops the complete fresh namespace only when all Printing rows, roles, and private objects are empty. Neither rollback is a cleanup shortcut. Preserve any member credentials/records under an approved retention plan.

On 2026-11-30 the member SQL was applied only to isolated staging `arsc-test` through manual Management API SQL execution, not `supabase db push`. Two synthetic test Auth accounts and an active verified member membership were created there. Their credentials are in `E:\OpenBot\Shared\arsc-printing-staging-test-accounts.dpapi.json`, encrypted with Windows DPAPI for the current Windows user; do not copy plaintext into chat, SQL, or Git. Staging retains the pre-existing order; test-created orders, jobs, storage objects, and worker rows are cleaned by the integration test.

Do not run this with `supabase db push`. Do not run it in shared production without collision preflight, backup/rollback proof, exact SQL review, and explicit owner approval.
