-- REVIEW ONLY. Do not apply until approved under DATA_AND_OPERATIONS_GUIDE.md.
-- Manual additive SQL migration for isolated schema `arsc_printing` ONLY.
-- NEVER run via `supabase db push`. Run `202612140001_printing_audit_fixes_preflight.sql` first.
-- Does NOT alter `public.*`, `public.user_roles`, `public.is_admin()`, or `storage.objects`.

BEGIN;

DO $$ BEGIN
  IF to_regnamespace('arsc_printing') IS NULL THEN
    RAISE EXCEPTION 'arsc_printing schema does not exist; stop and verify target project';
  END IF;
  IF EXISTS (
    SELECT pickup_code
    FROM arsc_printing.orders
    WHERE status IN ('pending_verification', 'approved', 'queued')
    GROUP BY pickup_code
    HAVING count(*) > 1
  ) THEN
    RAISE EXCEPTION 'Duplicate active pickup_code detected across pending_verification/approved/queued; resolve before indexing';
  END IF;
END $$;

-- 1. Include 'queued' in partial unique index orders_active_pickup and trigger assign_pickup_code()
DROP INDEX IF EXISTS arsc_printing.orders_active_pickup;
CREATE UNIQUE INDEX orders_active_pickup
  ON arsc_printing.orders (pickup_code)
  WHERE status IN ('pending_verification', 'approved', 'queued');

CREATE OR REPLACE FUNCTION arsc_printing.assign_pickup_code() RETURNS trigger
LANGUAGE plpgsql SET search_path = '' AS $$
DECLARE
  n integer;
  start_at integer := floor(random() * 10000)::integer;
  candidate text;
BEGIN
  IF NEW.pickup_code IS NOT NULL THEN RETURN NEW; END IF;
  -- Serialize allocation only; uniqueness remains enforced by the partial index.
  PERFORM pg_advisory_xact_lock(741982);
  FOR n IN 0..9999 LOOP
    candidate := 'ARSC-' || lpad(((start_at + n) % 10000)::text, 4, '0');
    IF NOT EXISTS (
      SELECT 1
      FROM arsc_printing.orders
      WHERE pickup_code = candidate
        AND status IN ('pending_verification', 'approved', 'queued')
    ) THEN
      NEW.pickup_code := candidate;
      RETURN NEW;
    END IF;
  END LOOP;
  RAISE EXCEPTION 'PICKUP_CAPACITY';
END $$;

REVOKE ALL ON FUNCTION arsc_printing.assign_pickup_code() FROM PUBLIC, anon, authenticated;

-- 2. Update admin_print_action:
--    - Accept o.status = 'queued' for reprint, reconcile, and cancel (when job is ready/failed)
--    - Strip file_path, payment_proof_path, file_url, payment_proof_url, creation_key from JSON output
CREATE OR REPLACE FUNCTION arsc_printing.admin_print_action(p_admin uuid, p_order uuid, p_action jsonb) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE
  o arsc_printing.orders;
  j arsc_printing.print_jobs;
  a text := p_action->>'action';
BEGIN
  IF NOT EXISTS (SELECT 1 FROM arsc_printing.user_roles WHERE user_id = p_admin AND role = 'admin') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  SELECT * INTO o FROM arsc_printing.orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'NOT_FOUND'; END IF;
  SELECT * INTO j FROM arsc_printing.print_jobs WHERE order_id = o.id AND revision = o.revision FOR UPDATE;

  -- Approval retries are idempotent even when the browser lost the previous response.
  IF a = 'approve' AND o.status = 'approved' AND j.id IS NOT NULL THEN
    IF j.target_worker_id IS DISTINCT FROM (p_action->>'workerId')::uuid
       OR j.printer_key IS DISTINCT FROM p_action->>'printerKey' THEN
      RAISE EXCEPTION 'IDEMPOTENCY_CONFLICT';
    END IF;
    RETURN jsonb_build_object(
      'order', to_jsonb(o) - 'capability_hash' - 'request_hash' - 'file_path' - 'payment_proof_path' - 'file_url' - 'payment_proof_url' - 'creation_key',
      'job', arsc_printing.print_job_response(j)
    );
  END IF;

  IF o.version <> (p_action->>'expectedVersion')::integer THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;

  IF a = 'review_legacy' AND o.legacy_review_required THEN
    o.legacy_review_required := false;
  ELSIF a IN ('verify_payment', 'reject_payment') AND o.status = 'pending_verification' THEN
    IF a = 'verify_payment' AND (o.payment_proof_path IS NULL OR o.payment_proof_deleted) THEN
      RAISE EXCEPTION 'DOCUMENT_NOT_READY';
    END IF;
    o.payment_status := CASE WHEN a = 'verify_payment' THEN 'verified' ELSE 'rejected' END;
    o.verified_by := p_admin;
    o.verified_at := clock_timestamp();
  ELSIF a IN ('approve', 'reprint') THEN
    IF o.legacy_review_required THEN RAISE EXCEPTION 'LEGACY_REVIEW_REQUIRED'; END IF;
    IF a = 'approve' THEN
      IF o.payment_status <> 'verified' THEN RAISE EXCEPTION 'PAYMENT_NOT_VERIFIED'; END IF;
      IF o.status <> 'pending_verification' THEN RAISE EXCEPTION 'INVALID_TRANSITION'; END IF;
      o.status := 'approved';
    ELSE
      IF o.status = 'approved' AND o.payment_status <> 'verified' THEN RAISE EXCEPTION 'PAYMENT_NOT_VERIFIED'; END IF;
      IF o.status = 'queued' AND (NOT o.member_auto_print OR o.payment_status = 'rejected') THEN RAISE EXCEPTION 'PAYMENT_NOT_VERIFIED'; END IF;
      IF o.status NOT IN ('approved', 'queued')
         OR j.id IS NULL
         OR j.status NOT IN ('failed', 'needs_reconciliation', 'backend_completed')
         OR (p_action->>'acknowledgeDuplicateRisk') IS DISTINCT FROM 'true' THEN
        RAISE EXCEPTION 'INVALID_TRANSITION';
      END IF;
      o.revision := o.revision + 1;
    END IF;
    IF o.file_path IS NULL OR o.file_deleted OR o.file_mime IS DISTINCT FROM 'application/pdf'
       OR o.file_sha256 IS NULL OR o.file_sha256 !~ '^[a-f0-9]{64}$'
       OR o.file_size IS NULL OR o.file_size NOT BETWEEN 1 AND 10485760
       OR o.actual_pages IS NULL OR o.actual_pages NOT BETWEEN 1 AND 500
       OR o.copies * o.actual_pages > 1000
       OR o.file_path NOT LIKE 'orders/' || o.id::text || '/document/%' THEN
      RAISE EXCEPTION 'DOCUMENT_NOT_READY';
    END IF;
    IF NOT EXISTS (
      SELECT 1 FROM arsc_printing.print_workers
      WHERE id = (p_action->>'workerId')::uuid AND enabled AND printer_key = p_action->>'printerKey'
    ) THEN
      RAISE EXCEPTION 'FORBIDDEN';
    END IF;
    o.approved_by := p_admin;
    o.approved_at := clock_timestamp();
    INSERT INTO arsc_printing.print_jobs (
      order_id, revision, target_worker_id, printer_key, document_path, document_sha256, document_size, options
    ) VALUES (
      o.id, o.revision, (p_action->>'workerId')::uuid, p_action->>'printerKey',
      o.file_path, o.file_sha256, o.file_size,
      jsonb_build_object(
        'copies', o.copies, 'paperSize', o.paper_size, 'colorMode', o.color_mode,
        'layout', o.layout, 'scaleMode', o.scale_mode, 'orientation', o.orientation
      )
    ) RETURNING * INTO j;
  ELSIF a = 'cancel' AND o.status IN ('pending_verification', 'approved', 'queued') THEN
    IF j.id IS NOT NULL AND j.status NOT IN ('ready', 'failed') THEN
      RAISE EXCEPTION 'INVALID_TRANSITION';
    END IF;
    IF j.id IS NOT NULL AND j.status = 'ready' THEN
      UPDATE arsc_printing.print_jobs
        SET status = 'failed', last_error_code = 'ORDER_CANCELLED', version = version + 1
        WHERE id = j.id RETURNING * INTO j;
    END IF;
    o.status := 'cancelled';
    o.cancelled_at := clock_timestamp();
    o.file_expires_at := clock_timestamp() + interval '1 hour';
    o.payment_proof_expires_at := clock_timestamp() + interval '24 hours';
  ELSIF a = 'deliver' AND o.status = 'approved' AND j.status = 'backend_completed' THEN
    o.status := 'delivered';
    o.delivered_at := clock_timestamp();
    o.file_expires_at := clock_timestamp() + interval '1 hour';
    o.payment_proof_expires_at := clock_timestamp() + interval '24 hours';
  ELSIF a = 'reconcile' AND o.status IN ('approved', 'queued') AND j.status = 'needs_reconciliation'
        AND p_action->>'resolution' = 'backend_completed'
        AND p_action->>'reasonCode' = 'OPERATOR_VERIFIED'
        AND length(p_action->>'backendJobId') BETWEEN 1 AND 128 THEN
    UPDATE arsc_printing.print_jobs
      SET status = 'backend_completed', backend_job_id = p_action->>'backendJobId', version = version + 1
      WHERE id = j.id RETURNING * INTO j;
  ELSE
    RAISE EXCEPTION 'INVALID_TRANSITION';
  END IF;

  UPDATE arsc_printing.orders
    SET status = o.status,
        payment_status = o.payment_status,
        verified_by = o.verified_by,
        verified_at = o.verified_at,
        legacy_review_required = o.legacy_review_required,
        approved_by = o.approved_by,
        approved_at = o.approved_at,
        revision = o.revision,
        delivered_at = o.delivered_at,
        cancelled_at = o.cancelled_at,
        file_expires_at = o.file_expires_at,
        payment_proof_expires_at = o.payment_proof_expires_at,
        version = version + 1
    WHERE id = o.id RETURNING * INTO o;

  IF j.id IS NOT NULL THEN
    INSERT INTO arsc_printing.print_job_events (event_id, job_id, actor_id, type, request_hash, result)
    VALUES (
      gen_random_uuid(), j.id, p_admin, a, 'admin',
      jsonb_build_object('status', j.status, 'orderStatus', o.status, 'orderVersion', o.version)
    );
  END IF;

  RETURN jsonb_build_object(
    'order', to_jsonb(o) - 'capability_hash' - 'request_hash' - 'file_path' - 'payment_proof_path' - 'file_url' - 'payment_proof_url' - 'creation_key',
    'job', CASE WHEN j.id IS NULL THEN NULL ELSE arsc_printing.print_job_response(j) END
  );
END $$;

-- 3. Update member_admin_payment_action: allow verify_payment on 'queued' AND 'delivered'
CREATE OR REPLACE FUNCTION arsc_printing.member_admin_payment_action(
  p_admin uuid, p_order uuid, p_action text, p_expected integer
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER SET search_path = '' AS $$
DECLARE o arsc_printing.orders;
BEGIN
  IF NOT EXISTS (SELECT 1 FROM arsc_printing.user_roles WHERE user_id = p_admin AND role = 'admin') THEN
    RAISE EXCEPTION 'FORBIDDEN';
  END IF;
  SELECT * INTO o FROM arsc_printing.orders WHERE id = p_order FOR UPDATE;
  IF NOT FOUND OR o.member_id IS NULL OR NOT o.member_auto_print THEN
    RAISE EXCEPTION 'INVALID_TRANSITION';
  END IF;
  IF p_action NOT IN ('verify_payment', 'reject_payment') THEN
    RAISE EXCEPTION 'INVALID_INPUT';
  END IF;
  IF p_action = 'verify_payment' AND o.status NOT IN ('queued', 'delivered') THEN
    RAISE EXCEPTION 'INVALID_TRANSITION';
  END IF;
  IF p_action = 'reject_payment' AND o.status <> 'queued' THEN
    RAISE EXCEPTION 'INVALID_TRANSITION';
  END IF;
  IF o.version <> p_expected THEN RAISE EXCEPTION 'STALE_VERSION'; END IF;
  IF p_action = 'verify_payment' AND o.payment_proof_path IS NOT NULL AND o.payment_proof_deleted THEN
    RAISE EXCEPTION 'DOCUMENT_NOT_READY';
  END IF;
  UPDATE arsc_printing.orders
    SET payment_status = CASE WHEN p_action = 'verify_payment' THEN 'verified' ELSE 'rejected' END,
        verified_by = p_admin,
        verified_at = clock_timestamp(),
        version = version + 1
    WHERE id = p_order RETURNING * INTO o;
  RETURN jsonb_build_object(
    'order', to_jsonb(o) - 'capability_hash' - 'request_hash' - 'file_path' - 'payment_proof_path' - 'file_url' - 'payment_proof_url' - 'creation_key'
  );
END $$;

-- 4. Revoke direct table SELECT from authenticated (keep EXECUTE on arsc_printing.is_admin())
REVOKE SELECT ON arsc_printing.orders, arsc_printing.print_jobs FROM authenticated;
GRANT EXECUTE ON FUNCTION arsc_printing.is_admin() TO authenticated;

REVOKE ALL ON FUNCTION arsc_printing.admin_print_action(uuid, uuid, jsonb),
  arsc_printing.member_admin_payment_action(uuid, uuid, text, integer)
  FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION arsc_printing.admin_print_action(uuid, uuid, jsonb),
  arsc_printing.member_admin_payment_action(uuid, uuid, text, integer)
  TO service_role;

NOTIFY pgrst, 'reload schema';
COMMIT;
