-- Manual rollback for the fresh arsc_printing namespace bootstrap only.
-- Guarded: refuses when any Printing records, auth roles, or private objects remain.
-- Never use as a way to remove member/operator accounts without a separate data plan.
BEGIN;
DO $$ BEGIN
  IF to_regnamespace('arsc_printing') IS NULL THEN RAISE EXCEPTION 'arsc_printing schema is absent; stop'; END IF;
  IF EXISTS(SELECT 1 FROM arsc_printing.orders)
     OR EXISTS(SELECT 1 FROM arsc_printing.user_roles)
     OR EXISTS(SELECT 1 FROM arsc_printing.print_workers)
     OR EXISTS(SELECT 1 FROM arsc_printing.print_jobs)
     OR EXISTS(SELECT 1 FROM arsc_printing.print_job_events) THEN
    RAISE EXCEPTION 'Printing data or roles remain; export/review before rollback';
  END IF;
  IF EXISTS(SELECT 1 FROM storage.objects WHERE bucket_id='arsc_printing_documents') THEN
    RAISE EXCEPTION 'Private Printing objects remain; retain/export before rollback';
  END IF;
  IF EXISTS(SELECT 1 FROM storage.buckets WHERE id='arsc_printing_documents' AND public) THEN
    RAISE EXCEPTION 'Printing bucket is public; stop and investigate';
  END IF;
END $$;
DELETE FROM storage.buckets WHERE id='arsc_printing_documents';
DROP SCHEMA arsc_printing CASCADE;
COMMIT;
