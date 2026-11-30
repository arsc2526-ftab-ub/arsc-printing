-- MANUAL PRODUCTION ROLLBACK ONLY. Review before use; never run via Supabase CLI.
-- Guarded to refuse rollback after any student member has a Printing order.
BEGIN;
DO $$
DECLARE
  operator_id uuid;
BEGIN
  SELECT id INTO operator_id FROM auth.users
  WHERE lower(email)='adesur@student.ub.ac.id';
  IF operator_id IS NULL THEN
    RAISE EXCEPTION 'Operator identity missing; stop and inspect manually';
  END IF;
  IF EXISTS (
    SELECT 1 FROM arsc_printing.orders o
    JOIN arsc_printing.member_memberships m ON m.user_id=o.member_id
    JOIN auth.users u ON u.id=m.user_id
    WHERE lower(u.email) LIKE '%@student.ub.ac.id'
      AND lower(u.email)<>'adesur@student.ub.ac.id'
  ) THEN
    RAISE EXCEPTION 'Student-owned Printing orders exist; preserve roles/memberships and handle manually';
  END IF;

  DELETE FROM arsc_printing.member_memberships m
  USING auth.users u
  WHERE u.id=m.user_id
    AND lower(u.email) LIKE '%@student.ub.ac.id'
    AND lower(u.email)<>'adesur@student.ub.ac.id'
    AND m.verified_by=operator_id;
  DELETE FROM arsc_printing.user_roles r
  USING auth.users u
  WHERE u.id=r.user_id
    AND lower(u.email) LIKE '%@student.ub.ac.id'
    AND lower(u.email)<>'adesur@student.ub.ac.id'
    AND r.role='customer';
  DELETE FROM arsc_printing.user_roles
  WHERE user_id=operator_id AND role='admin';
END $$;
COMMIT;
