alter table public.elitext_finance_expenses add column if not exists version bigint not null default 1 check(version>0);
alter table public.elitext_finance_expenses add column if not exists updated_by uuid references auth.users(id);
alter table public.elitext_hr_leave_requests add column if not exists version bigint not null default 1 check(version>0);
alter table public.elitext_hr_leave_requests add column if not exists updated_by uuid references auth.users(id);
drop trigger if exists elitext_finance_expense_stamp on public.elitext_finance_expenses;
create trigger elitext_finance_expense_stamp before insert or update on public.elitext_finance_expenses
for each row execute function public.elitext_stamp_finance_hr_record();
drop trigger if exists elitext_hr_leave_stamp on public.elitext_hr_leave_requests;
create trigger elitext_hr_leave_stamp before insert or update on public.elitext_hr_leave_requests
for each row execute function public.elitext_stamp_finance_hr_record();
drop policy if exists finance_expenses_update on public.elitext_finance_expenses;
create policy finance_expenses_update on public.elitext_finance_expenses for update to authenticated
using(public.elitext_has_permission(organization_id,'finance.manage'))
with check(public.elitext_has_permission(organization_id,'finance.manage') and updated_by=auth.uid()
 and (reviewed_by is null or reviewed_by=auth.uid()));
drop policy if exists hr_leave_update on public.elitext_hr_leave_requests;
create policy hr_leave_update on public.elitext_hr_leave_requests for update to authenticated
using(public.elitext_has_permission(organization_id,'hr.manage'))
with check(public.elitext_has_permission(organization_id,'hr.manage') and updated_by=auth.uid()
 and (decided_by is null or decided_by=auth.uid()));
