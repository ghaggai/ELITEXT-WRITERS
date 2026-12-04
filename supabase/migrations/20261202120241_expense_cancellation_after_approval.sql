-- The local expense workflow allows the creator/admin to cancel any unpaid
-- expense, including an approved one. Keep the cloud RLS transition aligned.
DROP POLICY IF EXISTS finance_expenses_cancel_update ON public.elitext_finance_expenses;
CREATE POLICY finance_expenses_cancel_update ON public.elitext_finance_expenses
FOR UPDATE TO authenticated
USING (
  status IN ('Recorded','Approved','Rejected','Cancelled')
  AND public.elitext_has_permission(organization_id,'finance.manage')
)
WITH CHECK (
  status='Cancelled'
  AND cancelled_at IS NOT NULL
  AND cancelled_by=auth.uid()
  AND updated_by=auth.uid()
);
