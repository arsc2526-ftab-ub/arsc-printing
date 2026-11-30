-- Manual rollback, member feature only. Do not run unless all member queues are drained.
-- The guard intentionally refuses rollback if member orders/jobs or member data exist.
BEGIN;
DO $$ BEGIN
  IF to_regclass('arsc_printing.orders') IS NULL OR to_regclass('arsc_printing.member_memberships') IS NULL THEN
    RAISE EXCEPTION 'Printing member schema is absent; stop';
  END IF;
  IF EXISTS(SELECT 1 FROM arsc_printing.orders WHERE member_id IS NOT NULL OR status='queued' OR member_auto_print)
     OR EXISTS(SELECT 1 FROM arsc_printing.member_memberships)
     OR EXISTS(SELECT 1 FROM arsc_printing.print_jobs j JOIN arsc_printing.orders o ON o.id=j.order_id WHERE o.member_id IS NOT NULL) THEN
    RAISE EXCEPTION 'Member-owned data or queue exists; export/resolve before rollback';
  END IF;
END $$;
DO $$ DECLARE definition text; old_predicate text:='AND q.next_attempt_at<=clock_timestamp() AND o.status=''approved'' AND o.payment_status=''verified'''; new_predicate text:='AND q.next_attempt_at<=clock_timestamp() AND ((o.status=''approved'' AND o.payment_status=''verified'') OR (o.status=''queued'' AND o.member_auto_print AND o.payment_status<>''rejected'' AND EXISTS(SELECT 1 FROM arsc_printing.member_memberships m WHERE m.user_id=o.member_id AND m.status=''verified'')))'; BEGIN
  SELECT pg_get_functiondef('arsc_printing.claim_print_job(uuid,uuid,text,text)'::regprocedure) INTO definition;
  IF length(definition)-length(replace(definition,new_predicate,''))<>length(new_predicate) THEN RAISE EXCEPTION 'claim_print_job predicate drift; stop and review'; END IF;
  EXECUTE replace(definition,new_predicate,old_predicate);
END $$;
DROP FUNCTION arsc_printing.member_enqueue_order(uuid,uuid);
DROP FUNCTION arsc_printing.member_admin_payment_action(uuid,uuid,text,integer);
DROP FUNCTION arsc_printing.member_admin_deliver_action(uuid,uuid,integer);
DROP TABLE arsc_printing.member_memberships;
ALTER TABLE arsc_printing.orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE arsc_printing.orders ADD CONSTRAINT orders_status_check
  CHECK(status IN ('pending_verification','approved','delivered','cancelled'));
ALTER TABLE arsc_printing.orders DROP COLUMN member_auto_print,DROP COLUMN member_id;
NOTIFY pgrst,'reload schema';
COMMIT;
