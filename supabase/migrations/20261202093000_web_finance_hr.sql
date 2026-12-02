-- V14.0 browser finance and people operations.
-- No bank details, tax identifiers, salary rates, payslips or private documents are stored here.
create table if not exists public.elitext_finance_suppliers (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 name text not null check(length(trim(name)) between 1 and 180),
 email text, phone text, address text, notes text,
 active boolean not null default true,
 created_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(organization_id,id)
);
create table if not exists public.elitext_finance_invoices (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 invoice_number text not null check(length(trim(invoice_number)) between 1 and 60),
 client_id uuid not null,
 issue_date date not null,
 due_date date not null,
 currency text not null default 'USD' check(currency in ('USD','KES','GBP','EUR')),
 description text not null check(length(trim(description)) between 1 and 500),
 quantity numeric(12,2) not null default 1 check(quantity>0),
 unit_price_cents bigint not null check(unit_price_cents>=0),
 subtotal_cents bigint not null check(subtotal_cents>=0),
 tax_cents bigint not null default 0 check(tax_cents>=0),
 total_cents bigint not null check(total_cents=subtotal_cents+tax_cents),
 status text not null default 'Draft' check(status in ('Draft','Issued','Part Paid','Paid','Void','Overdue')),
 notes text,
 version bigint not null default 1 check(version>0),
 created_by uuid not null references auth.users(id),
 updated_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(organization_id,id),
 unique(organization_id,invoice_number),
 foreign key(organization_id,client_id) references public.elitext_clients(organization_id,id)
);
create table if not exists public.elitext_finance_payments (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 invoice_id uuid not null,
 amount_cents bigint not null check(amount_cents>0),
 currency text not null check(currency in ('USD','KES','GBP','EUR')),
 paid_at date not null,
 method text not null check(method in ('Bank transfer','Wise','Card','Cash','M-Pesa','Other')),
 reference text not null check(length(trim(reference)) between 1 and 120),
 notes text,
 recorded_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 unique(organization_id,id),
 foreign key(organization_id,invoice_id) references public.elitext_finance_invoices(organization_id,id)
);
create unique index if not exists ix_elitext_finance_payment_reference
 on public.elitext_finance_payments(organization_id,reference);
create table if not exists public.elitext_finance_expenses (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 supplier_id uuid,
 description text not null check(length(trim(description)) between 1 and 300),
 category text not null check(length(trim(category)) between 1 and 80),
 amount_cents bigint not null check(amount_cents>0),
 currency text not null default 'KES' check(currency in ('USD','KES','GBP','EUR')),
 expense_date date not null,
 status text not null default 'Recorded' check(status in ('Recorded','Approved','Rejected')),
 reference text,
 notes text,
 created_by uuid not null references auth.users(id),
 reviewed_by uuid references auth.users(id),
 reviewed_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(organization_id,id),
 foreign key(organization_id,supplier_id) references public.elitext_finance_suppliers(organization_id,id)
);
create table if not exists public.elitext_hr_employees (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 employee_number text not null check(length(trim(employee_number)) between 1 and 40),
 full_name text not null check(length(trim(full_name)) between 1 and 180),
 work_email text, phone text, job_title text, department text,
 start_date date not null,
 employment_type text not null default 'Permanent' check(employment_type in ('Permanent','Contract','Temporary','Probation')),
 status text not null default 'Active' check(status in ('Active','On leave','Suspended','Terminated')),
 end_date date,
 notes text,
 version bigint not null default 1 check(version>0),
 created_by uuid not null references auth.users(id),
 updated_by uuid not null references auth.users(id),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(organization_id,id),
 unique(organization_id,employee_number),
 check(end_date is null or end_date>=start_date)
);
create table if not exists public.elitext_hr_leave_requests (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 employee_id uuid not null,
 leave_type text not null check(leave_type in ('Annual','Sick','Maternity','Paternity','Compassionate','Unpaid','Other')),
 from_date date not null,
 to_date date not null,
 reason text not null check(length(trim(reason)) between 1 and 1000),
 status text not null default 'Pending' check(status in ('Pending','Approved','Rejected','Cancelled')),
 decision_note text,
 requested_by uuid not null references auth.users(id),
 decided_by uuid references auth.users(id),
 decided_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique(organization_id,id),
 foreign key(organization_id,employee_id) references public.elitext_hr_employees(organization_id,id),
 check(to_date>=from_date)
);
create table if not exists public.elitext_admin_audit_events (
 id uuid primary key default gen_random_uuid(),
 organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 entity_type text not null,
 entity_id uuid not null,
 action text not null,
 actor_user_id uuid references auth.users(id),
 details jsonb not null default '{}'::jsonb,
 occurred_at timestamptz not null default now()
);
create index if not exists ix_elitext_finance_invoices_org_status on public.elitext_finance_invoices(organization_id,status,due_date);
create index if not exists ix_elitext_finance_payments_invoice on public.elitext_finance_payments(organization_id,invoice_id,paid_at);
create index if not exists ix_elitext_finance_expenses_org_date on public.elitext_finance_expenses(organization_id,expense_date desc);
create index if not exists ix_elitext_hr_employees_org_status on public.elitext_hr_employees(organization_id,status,full_name);
create index if not exists ix_elitext_hr_leave_org_status on public.elitext_hr_leave_requests(organization_id,status,from_date);
create index if not exists ix_elitext_admin_audit_org_time on public.elitext_admin_audit_events(organization_id,occurred_at desc);
alter table public.elitext_finance_suppliers enable row level security;
alter table public.elitext_finance_invoices enable row level security;
alter table public.elitext_finance_payments enable row level security;
alter table public.elitext_finance_expenses enable row level security;
alter table public.elitext_hr_employees enable row level security;
alter table public.elitext_hr_leave_requests enable row level security;
alter table public.elitext_admin_audit_events enable row level security;
create policy finance_suppliers_read on public.elitext_finance_suppliers for select to authenticated using(public.elitext_has_permission(organization_id,'finance.view') or public.elitext_has_permission(organization_id,'finance.manage'));
create policy finance_suppliers_insert on public.elitext_finance_suppliers for insert to authenticated with check(public.elitext_has_permission(organization_id,'finance.manage') and created_by=auth.uid());
create policy finance_suppliers_update on public.elitext_finance_suppliers for update to authenticated using(public.elitext_has_permission(organization_id,'finance.manage')) with check(public.elitext_has_permission(organization_id,'finance.manage'));
create policy finance_invoices_read on public.elitext_finance_invoices for select to authenticated using(public.elitext_has_permission(organization_id,'finance.view') or public.elitext_has_permission(organization_id,'finance.manage'));
create policy finance_invoices_insert on public.elitext_finance_invoices for insert to authenticated with check(public.elitext_has_permission(organization_id,'finance.manage') and created_by=auth.uid() and updated_by=auth.uid());
create policy finance_invoices_update on public.elitext_finance_invoices for update to authenticated using(public.elitext_has_permission(organization_id,'finance.manage')) with check(public.elitext_has_permission(organization_id,'finance.manage') and updated_by=auth.uid());
create policy finance_payments_read on public.elitext_finance_payments for select to authenticated using(public.elitext_has_permission(organization_id,'finance.view') or public.elitext_has_permission(organization_id,'finance.manage'));
create policy finance_payments_insert on public.elitext_finance_payments for insert to authenticated with check(public.elitext_has_permission(organization_id,'finance.manage') and recorded_by=auth.uid());
create policy finance_expenses_read on public.elitext_finance_expenses for select to authenticated using(public.elitext_has_permission(organization_id,'finance.view') or public.elitext_has_permission(organization_id,'finance.manage'));
create policy finance_expenses_insert on public.elitext_finance_expenses for insert to authenticated with check(public.elitext_has_permission(organization_id,'finance.manage') and created_by=auth.uid());
create policy finance_expenses_update on public.elitext_finance_expenses for update to authenticated using(public.elitext_has_permission(organization_id,'finance.manage')) with check(public.elitext_has_permission(organization_id,'finance.manage'));
create policy hr_employees_read on public.elitext_hr_employees for select to authenticated using(public.elitext_has_permission(organization_id,'hr.view') or public.elitext_has_permission(organization_id,'hr.manage'));
create policy hr_employees_insert on public.elitext_hr_employees for insert to authenticated with check(public.elitext_has_permission(organization_id,'hr.manage') and created_by=auth.uid() and updated_by=auth.uid());
create policy hr_employees_update on public.elitext_hr_employees for update to authenticated using(public.elitext_has_permission(organization_id,'hr.manage')) with check(public.elitext_has_permission(organization_id,'hr.manage') and updated_by=auth.uid());
create policy hr_leave_read on public.elitext_hr_leave_requests for select to authenticated using(public.elitext_has_permission(organization_id,'hr.view') or public.elitext_has_permission(organization_id,'hr.manage'));
create policy hr_leave_insert on public.elitext_hr_leave_requests for insert to authenticated with check(public.elitext_has_permission(organization_id,'hr.manage') and requested_by=auth.uid());
create policy hr_leave_update on public.elitext_hr_leave_requests for update to authenticated using(public.elitext_has_permission(organization_id,'hr.manage')) with check(public.elitext_has_permission(organization_id,'hr.manage'));
create policy admin_audit_read on public.elitext_admin_audit_events for select to authenticated using(
 public.elitext_has_permission(organization_id,'finance.view') or public.elitext_has_permission(organization_id,'finance.manage') or public.elitext_has_permission(organization_id,'hr.view') or public.elitext_has_permission(organization_id,'hr.manage')
);
revoke all on public.elitext_finance_suppliers,public.elitext_finance_invoices,public.elitext_finance_payments,public.elitext_finance_expenses,public.elitext_hr_employees,public.elitext_hr_leave_requests,public.elitext_admin_audit_events from anon,authenticated;
grant select,insert,update on public.elitext_finance_suppliers,public.elitext_finance_invoices,public.elitext_finance_expenses,public.elitext_hr_employees,public.elitext_hr_leave_requests to authenticated;
grant select,insert on public.elitext_finance_payments to authenticated;
grant select on public.elitext_admin_audit_events to authenticated;

-- Payments are append-only, must match the invoice currency and may not exceed its balance.
create or replace function public.elitext_validate_finance_payment()
returns trigger language plpgsql set search_path=public,pg_temp as $$
declare v_invoice public.elitext_finance_invoices; v_paid bigint;
begin
 select * into v_invoice from public.elitext_finance_invoices
  where organization_id=new.organization_id and id=new.invoice_id for update;
 if not found then raise exception 'Invoice not found'; end if;
 if v_invoice.currency<>new.currency then raise exception 'Payment currency must match the invoice currency'; end if;
 if v_invoice.status in ('Draft','Void') then raise exception 'Payments can only be recorded against issued invoices'; end if;
 select coalesce(sum(amount_cents),0) into v_paid from public.elitext_finance_payments
  where organization_id=new.organization_id and invoice_id=new.invoice_id;
 if v_paid+new.amount_cents>v_invoice.total_cents then raise exception 'Payment exceeds the outstanding invoice balance'; end if;
 return new;
end; $$;
drop trigger if exists elitext_finance_payment_validate on public.elitext_finance_payments;
create trigger elitext_finance_payment_validate before insert on public.elitext_finance_payments
for each row execute function public.elitext_validate_finance_payment();
create or replace function public.elitext_refresh_invoice_payment_status()
returns trigger language plpgsql set search_path=public,pg_temp as $$
declare v_total bigint; v_paid bigint; v_status text;
begin
 select total_cents,status into v_total,v_status from public.elitext_finance_invoices
  where organization_id=new.organization_id and id=new.invoice_id for update;
 select coalesce(sum(amount_cents),0) into v_paid from public.elitext_finance_payments
  where organization_id=new.organization_id and invoice_id=new.invoice_id;
 update public.elitext_finance_invoices
 set status=case when v_paid>=v_total then 'Paid' when v_paid>0 then 'Part Paid' else status end,
     updated_at=now(),version=version+1,updated_by=new.recorded_by
 where organization_id=new.organization_id and id=new.invoice_id and status not in ('Draft','Void');
 insert into public.elitext_admin_audit_events(organization_id,entity_type,entity_id,action,actor_user_id,details)
 values(new.organization_id,'invoice',new.invoice_id,'payment_recorded',new.recorded_by,
  jsonb_build_object('payment_id',new.id,'amount_cents',new.amount_cents,'currency',new.currency,'reference',new.reference));
 return new;
end; $$;
drop trigger if exists elitext_finance_payment_status on public.elitext_finance_payments;
create trigger elitext_finance_payment_status after insert on public.elitext_finance_payments
for each row execute function public.elitext_refresh_invoice_payment_status();
revoke all on function public.elitext_validate_finance_payment() from public,anon,authenticated;
revoke all on function public.elitext_refresh_invoice_payment_status() from public,anon,authenticated;
