# Production read-only preflight — 2026-11-30

Target checked: Supabase project `arsc` (`jyznguhencjwtzupxjjk`). The project API reported `ACTIVE_HEALTHY`. Catalog queries ran through the Management API SQL endpoint and performed no writes.

## Findings

- `arsc_printing` schema: absent; `public.orders`, `public.print_jobs`, and `public.print_workers`: absent.
- `public.user_roles`: present. `public.is_admin()` is `SECURITY DEFINER` and has no function-level `search_path` configuration.
- Shared `storage.buckets.documents`: present and `public=true`.
- `storage.objects` has 15 policies across shared applications. Three named policies apply to the `documents` bucket (`Anyone can read documents`, `Anyone can upload documents`, and `Only admins can delete documents`); other policies serve report attachments, profile pictures, and chat media.

## Gate

Do not run the legacy `public.*` migrations `202611180001..0003` or change `public.user_roles`, `public.is_admin()`, `documents`, or existing `storage.objects` policies. The Printing bootstrap is namespaced and creates a separate private `arsc_printing_documents` bucket, but remains an unapproved production change.

Before any production execution: review `202611260001_cloud_printing_namespace_bootstrap.sql`, then `202611300001_member_direct_print.sql` and `202611300002_member_admin_deliver.sql` as exact manual SQL; prove backup/restore and empty-schema preconditions; expose the dedicated schema through Data API; review bucket/storage policies and worker registration; obtain owner approval; execute through SQL Editor only; then run post-verification, contract smoke tests, and dated closeout. `202611300001_member_direct_print_rollback.sql` reverses only the member feature when its guard proves no member data remains. `202611260001_cloud_printing_namespace_rollback.sql` reverses the entire fresh namespace only when its empty-data guards pass.

The audit did not inspect rows or documents. It does not prove any production order/file state beyond the catalog facts above, and it did not apply SQL.
