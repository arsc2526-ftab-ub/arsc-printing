-- Idempotent delivery action for directly queued member orders.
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
REVOKE ALL ON FUNCTION arsc_printing.member_admin_deliver_action(uuid,uuid,integer) FROM PUBLIC,anon,authenticated;
GRANT EXECUTE ON FUNCTION arsc_printing.member_admin_deliver_action(uuid,uuid,integer) TO service_role;
