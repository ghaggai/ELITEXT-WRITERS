alter table public.elitext_finance_invoices
 drop constraint if exists elitext_finance_invoice_dates_check;
alter table public.elitext_finance_invoices
 add constraint elitext_finance_invoice_dates_check check(due_date>=issue_date);
alter table public.elitext_finance_invoices
 drop constraint if exists elitext_finance_invoice_subtotal_check;
alter table public.elitext_finance_invoices
 add constraint elitext_finance_invoice_subtotal_check check(subtotal_cents=round(quantity*unit_price_cents));
create or replace function public.elitext_stamp_finance_hr_record()
returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 if tg_op='INSERT' then
  new.version:=1;
 else
  if new.id is distinct from old.id or new.organization_id is distinct from old.organization_id then
   raise exception 'Record identity and organisation are immutable';
  end if;
  new.version:=old.version+1;
 end if;
 new.updated_at:=now();
 new.updated_by:=auth.uid();
 return new;
end; $$;
drop trigger if exists elitext_finance_invoice_stamp on public.elitext_finance_invoices;
create trigger elitext_finance_invoice_stamp before insert or update on public.elitext_finance_invoices
for each row execute function public.elitext_stamp_finance_hr_record();
drop trigger if exists elitext_hr_employee_stamp on public.elitext_hr_employees;
create trigger elitext_hr_employee_stamp before insert or update on public.elitext_hr_employees
for each row execute function public.elitext_stamp_finance_hr_record();
create or replace function public.elitext_refresh_invoice_payment_status()
returns trigger language plpgsql security definer set search_path=public,pg_temp as $$
declare v_total bigint; v_paid bigint;
begin
 select total_cents into v_total from public.elitext_finance_invoices
  where organization_id=new.organization_id and id=new.invoice_id for update;
 select coalesce(sum(amount_cents),0) into v_paid from public.elitext_finance_payments
  where organization_id=new.organization_id and invoice_id=new.invoice_id;
 update public.elitext_finance_invoices
 set status=case when v_paid>=v_total then 'Paid' when v_paid>0 then 'Part Paid' else status end
 where organization_id=new.organization_id and id=new.invoice_id and status not in ('Draft','Void');
 insert into public.elitext_admin_audit_events(organization_id,entity_type,entity_id,action,actor_user_id,details)
 values(new.organization_id,'invoice',new.invoice_id,'payment_recorded',new.recorded_by,
  jsonb_build_object('payment_id',new.id,'amount_cents',new.amount_cents,'currency',new.currency,'reference',new.reference));
 return new;
end; $$;
revoke all on function public.elitext_stamp_finance_hr_record() from public,anon,authenticated;
revoke all on function public.elitext_refresh_invoice_payment_status() from public,anon,authenticated;
