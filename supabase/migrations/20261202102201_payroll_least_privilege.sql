drop policy if exists payroll_profile_read on public.elitext_payroll_tax_profiles;
create policy payroll_profile_read on public.elitext_payroll_tax_profiles for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.prepare'));
drop policy if exists payroll_profile_insert on public.elitext_payroll_tax_profiles;
create policy payroll_profile_insert on public.elitext_payroll_tax_profiles for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'payroll.prepare') and created_by=auth.uid() and updated_by=auth.uid());
drop policy if exists payroll_profile_update on public.elitext_payroll_tax_profiles;
create policy payroll_profile_update on public.elitext_payroll_tax_profiles for update to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.prepare'))
 with check(public.elitext_has_permission(organization_id,'payroll.prepare') and updated_by=auth.uid());
drop policy if exists payroll_comp_read on public.elitext_payroll_compensation;
create policy payroll_comp_read on public.elitext_payroll_compensation for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.prepare'));
drop policy if exists payroll_comp_insert on public.elitext_payroll_compensation;
create policy payroll_comp_insert on public.elitext_payroll_compensation for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'payroll.prepare') and created_by=auth.uid());
