-- Serialize refund balance checks per original payment so concurrent devices cannot over-refund it.
create or replace function public.elitext_guard_finance_refund()
returns trigger
language plpgsql
security invoker
set search_path=public,pg_temp
as $$
declare
 v_payment public.elitext_finance_payments;
 v_refunded bigint;
begin
 select * into v_payment
 from public.elitext_finance_payments
 where organization_id=new.organization_id
   and id=new.payment_id
   and invoice_id=new.invoice_id
 for update;

 if not found or v_payment.currency<>new.currency then
  raise exception 'Refund payment or currency does not match';
 end if;

 select coalesce(sum(amount_cents),0)
 into v_refunded
 from public.elitext_finance_refunds
 where organization_id=new.organization_id
   and payment_id=new.payment_id;

 if v_refunded+new.amount_cents>v_payment.amount_cents then
  raise exception 'Refund exceeds the original payment balance';
 end if;

 return new;
end
$$;

revoke all on function public.elitext_guard_finance_refund() from public,anon,authenticated;
