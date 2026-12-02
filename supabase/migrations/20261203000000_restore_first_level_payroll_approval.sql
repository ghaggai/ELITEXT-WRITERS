-- Re-apply the first-level payroll approval rules (20261202121000/122500), which
-- were ordered before the shared payroll tables and are overridden on a fresh replay.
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

CREATE OR REPLACE FUNCTION public.elitext_approve_payroll_run(
  p_organization_id uuid,p_run_id uuid,p_expected_version bigint,p_decision text,p_note text
)
RETURNS public.elitext_payroll_runs
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path=public,pg_temp
AS $$
DECLARE
  v public.elitext_payroll_runs;
  v_level integer;
  v_count integer;
BEGIN
  SELECT * INTO v FROM public.elitext_payroll_runs
  WHERE organization_id=p_organization_id AND id=p_run_id FOR UPDATE;
  IF NOT FOUND OR v.status<>'Reviewed' OR v.version<>p_expected_version THEN
    RAISE EXCEPTION 'Payroll run changed or is not awaiting approval';
  END IF;
  v_level:=coalesce((
    SELECT max(level)+1 FROM public.elitext_payroll_approvals
    WHERE organization_id=p_organization_id AND run_id=p_run_id
  ),1);
  IF v.required_approvals=2 AND v_level=1 THEN
    IF NOT public.elitext_has_permission(p_organization_id,'payroll.approve_l1')
       AND NOT public.elitext_has_permission(p_organization_id,'payroll.approve') THEN
      RAISE EXCEPTION 'Permission denied: payroll.approve_l1 or payroll.approve' USING errcode='42501';
    END IF;
  ELSIF NOT public.elitext_has_permission(p_organization_id,'payroll.approve') THEN
    RAISE EXCEPTION 'Permission denied: payroll.approve' USING errcode='42501';
  END IF;
  IF p_decision NOT IN ('Approved','Rejected') THEN RAISE EXCEPTION 'Invalid payroll decision'; END IF;
  IF v_level>v.required_approvals THEN RAISE EXCEPTION 'All approval levels are already complete'; END IF;
  IF EXISTS(
    SELECT 1 FROM public.elitext_payroll_approvals
    WHERE organization_id=p_organization_id AND run_id=p_run_id AND decided_by=auth.uid()
  ) THEN RAISE EXCEPTION 'A different authorised user must complete the next approval level'; END IF;
  INSERT INTO public.elitext_payroll_approvals(organization_id,run_id,level,decision,note,decided_by)
  VALUES(p_organization_id,p_run_id,v_level,p_decision,nullif(trim(p_note),''),auth.uid());
  IF p_decision='Rejected' THEN
    UPDATE public.elitext_payroll_runs SET status='Cancelled',version=version+1
    WHERE organization_id=p_organization_id AND id=p_run_id RETURNING * INTO v;
  ELSE
    SELECT count(*) INTO v_count FROM public.elitext_payroll_approvals
    WHERE organization_id=p_organization_id AND run_id=p_run_id AND decision='Approved';
    IF v_count>=v.required_approvals THEN
      UPDATE public.elitext_payroll_runs
      SET status='Approved',approved_by=auth.uid(),approved_at=now(),version=version+1
      WHERE organization_id=p_organization_id AND id=p_run_id RETURNING * INTO v;
    ELSE
      UPDATE public.elitext_payroll_runs SET version=version+1
      WHERE organization_id=p_organization_id AND id=p_run_id RETURNING * INTO v;
    END IF;
  END IF;
  RETURN v;
END;
$$;
REVOKE ALL ON FUNCTION public.elitext_approve_payroll_run(uuid,uuid,bigint,text,text) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.elitext_approve_payroll_run(uuid,uuid,bigint,text,text) TO authenticated;
