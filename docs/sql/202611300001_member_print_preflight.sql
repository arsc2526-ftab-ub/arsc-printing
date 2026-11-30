-- READ ONLY. Run against the confirmed production project before manual SQL review.
-- Expected project ref: jyznguhencjwtzupxjjk (arsc). Do not use supabase db push.
SELECT current_database() AS database_name, current_user AS execution_role;
SELECT n.nspname AS schema_name,c.relname AS object_name,c.relkind AS object_kind
FROM pg_class c JOIN pg_namespace n ON n.oid=c.relnamespace
WHERE (n.nspname='arsc_printing') OR (n.nspname='public' AND c.relname IN ('orders','user_roles'))
ORDER BY 1,2;
SELECT p.proname AS function_name,pg_get_function_identity_arguments(p.oid) AS arguments,
       p.prosecdef AS security_definer,p.proconfig AS function_config
FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace
WHERE n.nspname='public' AND p.proname='is_admin';
SELECT id,public AS is_public FROM storage.buckets WHERE id IN ('documents','arsc_printing_documents');
SELECT policyname,cmd,roles,qual,with_check FROM pg_policies
WHERE schemaname='storage' AND tablename='objects';
SELECT table_schema,table_name,grantee,privilege_type
FROM information_schema.role_table_grants
WHERE table_schema IN ('public','arsc_printing')
  AND table_name IN ('orders','user_roles','member_memberships','print_jobs','print_workers')
ORDER BY 1,2,3,4;
