-- Allow the explicitly authorised first-level payroll approver to advance the
-- approval version on a two-person payroll run. The trigger still validates
-- the recorded approval actor, level and state transition.
-- Guarded: shared payroll tables are created later (20261202133000), so a fresh
-- replay skips this step; the final state is restored by a later migration.
DO $guard$
BEGIN
IF to_regclass('public.elitext_payroll_runs') IS NOT NULL THEN
EXECUTE $body$
DROP POLICY IF EXISTS payroll_runs_update ON public.elitext_payroll_runs;
CREATE POLICY payroll_runs_update ON public.elitext_payroll_runs
FOR UPDATE TO authenticated
USING (
  public.elitext_has_permission(organization_id,'payroll.prepare')
  OR public.elitext_has_permission(organization_id,'payroll.approve')
  OR public.elitext_has_permission(organization_id,'payroll.approve_l1')
  OR public.elitext_has_permission(organization_id,'payroll.pay')
)
WITH CHECK (
  public.elitext_has_permission(organization_id,'payroll.prepare')
  OR public.elitext_has_permission(organization_id,'payroll.approve')
  OR public.elitext_has_permission(organization_id,'payroll.approve_l1')
  OR public.elitext_has_permission(organization_id,'payroll.pay')
);
$body$;
END IF;
END
$guard$;
