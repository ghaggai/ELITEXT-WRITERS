create or replace function public.elitext_issue_credit_note(p_organization_id uuid,p_invoice_id uuid,p_credit_number text,p_issue_date date,p_reason text,p_lines jsonb)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_id uuid;v_invoice public.elitext_finance_invoices;v_line jsonb;v_no integer:=0;v_sub bigint:=0;v_tax bigint:=0;v_total bigint:=0;v_gross bigint;v_disc bigint;v_taxrate numeric;v_q numeric;v_price bigint;v_credited bigint;
begin
 if not public.elitext_has_permission(p_organization_id,'finance.manage') then raise exception 'Permission denied: finance.manage' using errcode='42501';end if;
 select * into v_invoice from public.elitext_finance_invoices where organization_id=p_organization_id and id=p_invoice_id and status in ('Issued','Part Paid','Paid') for update;
 if not found then raise exception 'Credit notes require an issued invoice';end if;
 if jsonb_typeof(p_lines)<>'array' or jsonb_array_length(p_lines)=0 then raise exception 'Credit note requires at least one line';end if;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  v_q:=(v_line->>'quantity')::numeric;v_price:=(v_line->>'unit_price_cents')::bigint;v_disc:=coalesce((v_line->>'discount_cents')::bigint,0);v_taxrate:=coalesce((v_line->>'tax_rate')::numeric,0);
  if v_q<=0 or v_price<0 or v_disc<0 or v_taxrate<0 or v_taxrate>100 then raise exception 'Invalid credit note line';end if;
  v_gross:=round(v_q*v_price)::bigint-v_disc;if v_gross<0 then raise exception 'Credit line discount exceeds gross';end if;
  v_sub:=v_sub+v_gross;v_tax:=v_tax+round(v_gross*v_taxrate/100)::bigint;v_no:=v_no+1;
 end loop;
 v_total:=v_sub+v_tax;
 select coalesce(sum(total_cents),0) into v_credited from public.elitext_finance_credit_notes where organization_id=p_organization_id and invoice_id=p_invoice_id and status='Issued';
 if v_total<=0 or v_credited+v_total>v_invoice.total_cents then raise exception 'Credit note exceeds the remaining invoice value';end if;
 insert into public.elitext_finance_credit_notes(organization_id,invoice_id,credit_number,issue_date,reason,currency,subtotal_cents,tax_cents,total_cents,status,created_by,updated_by)
 values(p_organization_id,p_invoice_id,trim(p_credit_number),p_issue_date,trim(p_reason),v_invoice.currency,v_sub,v_tax,v_total,'Draft',auth.uid(),auth.uid()) returning id into v_id;
 v_no:=0;
 for v_line in select value from jsonb_array_elements(p_lines) loop
  v_no:=v_no+1;v_q:=(v_line->>'quantity')::numeric;v_price:=(v_line->>'unit_price_cents')::bigint;v_disc:=coalesce((v_line->>'discount_cents')::bigint,0);v_taxrate:=coalesce((v_line->>'tax_rate')::numeric,0);v_gross:=round(v_q*v_price)::bigint-v_disc;
  insert into public.elitext_finance_credit_note_lines(organization_id,credit_note_id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate,line_subtotal_cents,line_tax_cents,line_total_cents,created_by)
  values(p_organization_id,v_id,v_no,trim(v_line->>'description'),v_q,v_price,v_disc,v_taxrate,v_gross,round(v_gross*v_taxrate/100)::bigint,v_gross+round(v_gross*v_taxrate/100)::bigint,auth.uid());
 end loop;
 update public.elitext_finance_credit_notes set status='Issued',updated_by=auth.uid(),updated_at=now(),version=version+1 where organization_id=p_organization_id and id=v_id;
 return v_id;
end $$;
revoke all on function public.elitext_issue_credit_note(uuid,uuid,text,date,text,jsonb) from public,anon;
grant execute on function public.elitext_issue_credit_note(uuid,uuid,text,date,text,jsonb) to authenticated;
