-- READ ONLY PREFLIGHT. Run against the confirmed production project before manual SQL review.
-- Expected project ref: jyznguhencjwtzupxjjk (arsc). Do not use supabase db push.

SELECT current_database() AS database_name, current_user AS execution_role;

-- 1. Verify arsc_printing schema objects and protected public.* fingerprints
SELECT n.nspname AS schema_name, c.relname AS object_name, c.relkind AS object_kind
FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
WHERE (n.nspname = 'arsc_printing')
   OR (n.nspname = 'public' AND c.relname IN ('orders', 'user_roles'))
ORDER BY 1, 2;

-- 2. Verify current orders_active_pickup index definition
SELECT schemaname, tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'arsc_printing' AND indexname = 'orders_active_pickup';

-- 3. Check for duplicate pickup_code across pending_verification, approved, and queued (must return 0 rows)
SELECT pickup_code, count(*) AS row_count, array_agg(id ORDER BY created_at) AS order_ids
FROM arsc_printing.orders
WHERE status IN ('pending_verification', 'approved', 'queued')
GROUP BY pickup_code
HAVING count(*) > 1;

-- 4. Inspect current definitions/signatures of target arsc_printing functions and protected public.is_admin()
SELECT n.nspname AS schema_name, p.proname AS function_name,
       pg_get_function_identity_arguments(p.oid) AS arguments,
       p.prosecdef AS security_definer, p.proconfig AS function_config
FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
WHERE (n.nspname = 'arsc_printing' AND p.proname IN ('assign_pickup_code', 'admin_print_action', 'member_admin_payment_action', 'is_admin'))
   OR (n.nspname = 'public' AND p.proname = 'is_admin')
ORDER BY 1, 2;

-- 5. Inspect current table grants for arsc_printing.orders & print_jobs and storage bucket privacy
SELECT table_schema, table_name, grantee, privilege_type
FROM information_schema.role_table_grants
WHERE table_schema = 'arsc_printing'
  AND table_name IN ('orders', 'print_jobs', 'user_roles', 'member_memberships', 'print_workers')
ORDER BY 1, 2, 3, 4;

SELECT id, public AS is_public
FROM storage.buckets
WHERE id IN ('documents', 'arsc_printing_documents');
