-- Payroll preparation needs approved leave data for unpaid-leave proration.
-- This grants SELECT only; it does not grant HR write or approval privileges.
DROP POLICY IF EXISTS hr_leave_read ON public.elitext_hr_leave_requests;
CREATE POLICY hr_leave_read ON public.elitext_hr_leave_requests
FOR SELECT TO authenticated
USING (
  public.elitext_has_permission(organization_id,'hr.view')
  OR public.elitext_has_permission(organization_id,'hr.manage')
  OR public.elitext_has_permission(organization_id,'payroll.prepare')
);
