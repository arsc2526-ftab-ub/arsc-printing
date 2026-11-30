-- Additive, Printing-owned member identity and direct queue policy.
-- Apply to the isolated arsc-test project first. Production artifact is in docs/sql/.
BEGIN;
ALTER TABLE arsc_printing.orders
  ADD COLUMN IF NOT EXISTS member_id uuid REFERENCES auth.users(id),
  ADD COLUMN IF NOT EXISTS member_auto_print boolean NOT NULL DEFAULT false;
ALTER TABLE arsc_printing.orders DROP CONSTRAINT IF EXISTS orders_status_check;
ALTER TABLE arsc_printing.orders ADD CONSTRAINT orders_status_check
  CHECK(status IN ('pending_verification','queued','approved','delivered','cancelled'));
CREATE TABLE IF NOT EXISTS arsc_printing.member_memberships(
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  status text NOT NULL CHECK(status IN ('pending','verified','suspended')),
  verified_by uuid REFERENCES auth.users(id),
  verified_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK((status='verified')=(verified_by IS NOT NULL AND verified_at IS NOT NULL))
);
ALTER TABLE arsc_printing.member_memberships ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON arsc_printing.member_memberships FROM anon,authenticated;
GRANT ALL ON arsc_printing.member_memberships TO service_role;
CREATE INDEX IF NOT EXISTS orders_member_created ON arsc_printing.orders(member_id,created_at DESC) WHERE member_id IS NOT NULL;
CREATE OR REPLACE FUNCTION arsc_printing.member_enqueue_order(p_order uuid,p_member uuid) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o arsc_printing.orders; w arsc_printing.print_workers; j arsc_printing.print_jobs; BEGIN
  IF NOT EXISTS(SELECT 1 FROM auth.users u JOIN arsc_printing.member_memberships m ON m.user_id=u.id
    WHERE u.id=p_member AND u.email_confirmed_at IS NOT NULL AND m.status='verified') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT * INTO o FROM arsc_printing.orders WHERE id=p_order FOR UPDATE;
  IF NOT FOUND OR o.member_id IS DISTINCT FROM p_member THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  IF o.status='queued' AND o.member_auto_print THEN
    SELECT * INTO j FROM arsc_printing.print_jobs WHERE order_id=o.id AND revision=o.revision;
    IF FOUND THEN RETURN jsonb_build_object('orderId',o.id,'status',o.status,'job',arsc_printing.print_job_response(j)); END IF;
  END IF;
  IF o.status<>'pending_verification' OR o.legacy_review_required OR o.file_path IS NULL OR o.file_deleted
    OR o.file_mime IS DISTINCT FROM 'application/pdf' OR o.file_sha256 IS NULL OR o.file_size NOT BETWEEN 1 AND 10485760
    OR o.actual_pages IS NULL OR o.actual_pages NOT BETWEEN 1 AND 500 OR o.copies*o.actual_pages>1000
    OR o.file_path NOT LIKE 'orders/'||o.id::text||'/document/%' THEN RAISE EXCEPTION 'DOCUMENT_NOT_READY'; END IF;
  SELECT * INTO w FROM arsc_printing.print_workers WHERE enabled ORDER BY id LIMIT 1;
  IF NOT FOUND THEN RAISE EXCEPTION 'NO_WORKER'; END IF;
  INSERT INTO arsc_printing.print_jobs(order_id,revision,target_worker_id,printer_key,document_path,document_sha256,document_size,options)
  VALUES(o.id,o.revision,w.id,w.printer_key,o.file_path,o.file_sha256,o.file_size,
    jsonb_build_object('copies',o.copies,'paperSize',o.paper_size,'colorMode',o.color_mode,'layout',o.layout,'scaleMode',o.scale_mode,'orientation',o.orientation)) RETURNING * INTO j;
  UPDATE arsc_printing.orders SET status='queued',member_auto_print=true,version=version+1 WHERE id=o.id RETURNING * INTO o;
  RETURN jsonb_build_object('orderId',o.id,'status',o.status,'job',arsc_printing.print_job_response(j));
END $$;
CREATE OR REPLACE FUNCTION arsc_printing.member_admin_payment_action(p_admin uuid,p_order uuid,p_action text,p_expected integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o arsc_printing.orders; BEGIN
  IF NOT EXISTS(SELECT 1 FROM arsc_printing.user_roles WHERE user_id=p_admin AND role='admin') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT * INTO o FROM arsc_printing.orders WHERE id=p_order FOR UPDATE;
  IF NOT FOUND OR o.member_id IS NULL OR NOT o.member_auto_print OR o.status<>'queued' THEN RAISE EXCEPTION 'INVALID_TRANSITION'; END IF;
  IF o.version<>p_expected THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
  IF p_action NOT IN ('verify_payment','reject_payment') THEN RAISE EXCEPTION 'INVALID_INPUT'; END IF;
  IF p_action='verify_payment' AND o.payment_proof_path IS NOT NULL AND o.payment_proof_deleted THEN RAISE EXCEPTION 'DOCUMENT_NOT_READY'; END IF;
  UPDATE arsc_printing.orders SET payment_status=CASE WHEN p_action='verify_payment' THEN 'verified' ELSE 'rejected' END,
    verified_by=p_admin,verified_at=clock_timestamp(),version=version+1 WHERE id=p_order RETURNING * INTO o;
  RETURN jsonb_build_object('order',to_jsonb(o)-'capability_hash'-'request_hash'-'file_path'-'payment_proof_path');
END $$;
CREATE OR REPLACE FUNCTION arsc_printing.member_admin_deliver_action(p_admin uuid,p_order uuid,p_expected integer) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$
DECLARE o arsc_printing.orders; j arsc_printing.print_jobs; BEGIN
  IF NOT EXISTS(SELECT 1 FROM arsc_printing.user_roles WHERE user_id=p_admin AND role='admin') THEN RAISE EXCEPTION 'FORBIDDEN'; END IF;
  SELECT * INTO o FROM arsc_printing.orders WHERE id=p_order FOR UPDATE;
  IF NOT FOUND OR o.member_id IS NULL OR NOT o.member_auto_print OR o.status<>'queued' THEN RAISE EXCEPTION 'INVALID_TRANSITION'; END IF;
  IF o.version<>p_expected THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
  SELECT * INTO j FROM arsc_printing.print_jobs WHERE order_id=o.id AND revision=o.revision FOR UPDATE;
  IF NOT FOUND OR j.status<>'backend_completed' THEN RAISE EXCEPTION 'INVALID_TRANSITION'; END IF;
  UPDATE arsc_printing.orders SET status='delivered',delivered_at=clock_timestamp(),file_expires_at=clock_timestamp()+interval '1 hour',payment_proof_expires_at=clock_timestamp()+interval '24 hours',version=version+1
    WHERE id=o.id RETURNING * INTO o;
  INSERT INTO arsc_printing.print_job_events(event_id,job_id,actor_id,type,request_hash,result)
    VALUES(gen_random_uuid(),j.id,p_admin,'deliver','admin',jsonb_build_object('status',j.status,'orderStatus',o.status,'orderVersion',o.version));
  RETURN jsonb_build_object('order',to_jsonb(o)-'capability_hash'-'request_hash'-'file_path'-'payment_proof_path','job',arsc_printing.print_job_response(j));
END $$;
DO $$ DECLARE definition text; old_predicate text:='AND q.next_attempt_at<=clock_timestamp() AND o.status=''approved'' AND o.payment_status=''verified'''; new_predicate text:='AND q.next_attempt_at<=clock_timestamp() AND ((o.status=''approved'' AND o.payment_status=''verified'') OR (o.status=''queued'' AND o.member_auto_print AND o.payment_status<>''rejected'' AND EXISTS(SELECT 1 FROM arsc_printing.member_memberships m WHERE m.user_id=o.member_id AND m.status=''verified'')))'; BEGIN
  SELECT pg_get_functiondef('arsc_printing.claim_print_job(uuid,uuid,text,text)'::regprocedure) INTO definition;
  IF length(definition)-length(replace(definition,old_predicate,''))<>length(old_predicate) THEN RAISE EXCEPTION 'claim_print_job predicate drift; stop and review'; END IF;
  EXECUTE replace(definition,old_predicate,new_predicate);
END $$;
REVOKE ALL ON FUNCTION arsc_printing.member_enqueue_order(uuid,uuid),arsc_printing.member_admin_payment_action(uuid,uuid,text,integer),arsc_printing.member_admin_deliver_action(uuid,uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION arsc_printing.member_enqueue_order(uuid,uuid),arsc_printing.member_admin_payment_action(uuid,uuid,text,integer),arsc_printing.member_admin_deliver_action(uuid,uuid,integer) TO service_role;
NOTIFY pgrst,'reload schema';
COMMIT;
