-- MANUAL PRODUCTION SQL ONLY. Do not run via Supabase CLI/db push.
-- Current production inventory evidence (2026-11-30): 30 @student.ub.ac.id accounts,
-- including exactly one adesur@student.ub.ac.id; 29 other emails. Re-run preflight first.
-- Assigns only Printing-owned roles/memberships; never alters auth.users/shared roles.
BEGIN;
DO $$
DECLARE
  operator_id uuid;
  student_count integer;
  other_student_count integer;
BEGIN
  SELECT id INTO operator_id
  FROM auth.users
  WHERE lower(email)='adesur@student.ub.ac.id';
  IF operator_id IS NULL THEN
    RAISE EXCEPTION 'Exact operator account adesur@student.ub.ac.id not found';
  END IF;

  SELECT count(*) INTO student_count
  FROM auth.users
  WHERE lower(email) LIKE '%@student.ub.ac.id';
  IF student_count <> 30 THEN
    RAISE EXCEPTION 'Student-account inventory changed from reviewed count 30; stop and re-review';
  END IF;
  SELECT count(*) INTO other_student_count
  FROM auth.users
  WHERE lower(email) LIKE '%@student.ub.ac.id'
    AND lower(email)<>'adesur@student.ub.ac.id';
  IF other_student_count <> 29 THEN
    RAISE EXCEPTION 'Expected 29 other student accounts; stop and re-review';
  END IF;

  INSERT INTO arsc_printing.user_roles(user_id,role)
  VALUES(operator_id,'admin')
  ON CONFLICT(user_id,role) DO NOTHING;

  INSERT INTO arsc_printing.user_roles(user_id,role)
  SELECT id,'customer'
  FROM auth.users
  WHERE lower(email) LIKE '%@student.ub.ac.id'
    AND lower(email)<>'adesur@student.ub.ac.id'
  ON CONFLICT(user_id,role) DO NOTHING;

  -- The explicit owner instruction authorizes ARSC membership for every account in
  -- this domain. Auth email confirmation remains a separate sign-in requirement.
  INSERT INTO arsc_printing.member_memberships(user_id,status,verified_by,verified_at)
  SELECT id,'verified',operator_id,clock_timestamp()
  FROM auth.users
  WHERE lower(email) LIKE '%@student.ub.ac.id'
    AND lower(email)<>'adesur@student.ub.ac.id'
  ON CONFLICT(user_id) DO UPDATE
  SET status='verified',verified_by=EXCLUDED.verified_by,verified_at=EXCLUDED.verified_at;

  -- Enforce the requested operator/member split within this student-email set.
  DELETE FROM arsc_printing.user_roles r
  WHERE r.role='admin'
    AND r.user_id IN (
      SELECT id FROM auth.users
      WHERE lower(email) LIKE '%@student.ub.ac.id'
        AND lower(email)<>'adesur@student.ub.ac.id'
    );

  RAISE NOTICE 'Printing role mapping prepared: 1 operator, % student members',other_student_count;
END $$;
COMMIT;
