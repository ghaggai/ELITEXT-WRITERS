-- Complete first-level approver read access without granting payroll profile access.
drop policy if exists payroll_employees_read on public.elitext_hr_employees;
create policy payroll_employees_read on public.elitext_hr_employees for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.view') or public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.approve') or public.elitext_has_permission(organization_id,'payroll.approve_l1') or public.elitext_has_permission(organization_id,'payroll.pay') or public.elitext_has_permission(organization_id,'payroll.config'));
drop policy if exists payroll_runs_read on public.elitext_payroll_runs;
create policy payroll_runs_read on public.elitext_payroll_runs for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.view') or public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.approve') or public.elitext_has_permission(organization_id,'payroll.approve_l1') or public.elitext_has_permission(organization_id,'payroll.pay') or public.elitext_has_permission(organization_id,'payroll.config'));
drop policy if exists payroll_slips_read on public.elitext_payroll_slips;
create policy payroll_slips_read on public.elitext_payroll_slips for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.view') or public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.approve') or public.elitext_has_permission(organization_id,'payroll.approve_l1') or public.elitext_has_permission(organization_id,'payroll.pay') or public.elitext_has_permission(organization_id,'payroll.config'));
drop policy if exists payroll_approvals_read on public.elitext_payroll_approvals;
create policy payroll_approvals_read on public.elitext_payroll_approvals for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.view') or public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.approve') or public.elitext_has_permission(organization_id,'payroll.approve_l1'));
drop policy if exists payroll_remittances_read on public.elitext_payroll_remittances;
create policy payroll_remittances_read on public.elitext_payroll_remittances for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.view') or public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'payroll.approve') or public.elitext_has_permission(organization_id,'payroll.approve_l1') or public.elitext_has_permission(organization_id,'payroll.pay') or public.elitext_has_permission(organization_id,'payroll.config'));
