-- Unify the order workflow across desktop and browser, and preserve final invoice word counts.
-- Requested pages are estimates; actual submitted/approved pages may be higher.

alter table public.elitext_finance_invoice_lines
 add column if not exists word_count integer;

do $$
begin
 if not exists(select 1 from pg_constraint where conrelid='public.elitext_finance_invoice_lines'::regclass and conname='elitext_finance_invoice_lines_word_count_check') then
  alter table public.elitext_finance_invoice_lines
   add constraint elitext_finance_invoice_lines_word_count_check
   check(word_count is null or word_count>=1) not valid;
 end if;
end $$;
alter table public.elitext_finance_invoice_lines validate constraint elitext_finance_invoice_lines_word_count_check;

-- Atomically replace the lines of a mapped draft invoice.
-- The function is SECURITY INVOKER: invoice and line RLS policies remain in force.
CREATE OR REPLACE FUNCTION public.elitext_replace_draft_invoice_lines(
  p_organization_id uuid,
  p_invoice_id uuid,
  p_expected_version bigint,
  p_invoice jsonb,
  p_lines jsonb
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY INVOKER
SET search_path=public,pg_temp
AS $$
DECLARE
  v_invoice public.elitext_finance_invoices;
  v_line jsonb;
  v_client uuid;
  v_currency text;
  v_no integer := 0;
  v_quantity numeric;
  v_unit_price bigint;
  v_discount bigint;
  v_tax_rate numeric;
  v_word_count integer;
  v_gross bigint;
BEGIN
  IF NOT public.elitext_has_permission(p_organization_id,'finance.manage') THEN
    RAISE EXCEPTION 'Permission denied: finance.manage' USING errcode='42501';
  END IF;
  IF auth.uid() IS NULL OR jsonb_typeof(p_invoice)<>'object'
     OR jsonb_typeof(p_lines)<>'array'
     OR jsonb_array_length(p_lines)<1 OR jsonb_array_length(p_lines)>100 THEN
    RAISE EXCEPTION 'A valid invoice header and between 1 and 100 invoice lines are required';
  END IF;

  SELECT * INTO v_invoice
  FROM public.elitext_finance_invoices
  WHERE organization_id=p_organization_id AND id=p_invoice_id
  FOR UPDATE;

  IF NOT FOUND OR v_invoice.status<>'Draft' OR v_invoice.version<>p_expected_version THEN
    RAISE EXCEPTION 'Invoice is no longer a draft or its version has changed';
  END IF;

  v_client := (p_invoice->>'client_id')::uuid;
  v_currency := upper(trim(p_invoice->>'currency'));
  IF NOT EXISTS (
    SELECT 1 FROM public.elitext_clients
    WHERE organization_id=p_organization_id AND id=v_client AND deleted_at IS NULL
  ) THEN RAISE EXCEPTION 'Invoice client is missing or archived'; END IF;
  IF v_currency NOT IN ('KES','USD','GBP','EUR') THEN
    RAISE EXCEPTION 'Unsupported invoice currency';
  END IF;
  IF nullif(trim(p_invoice->>'invoice_number'),'') IS NULL
     OR nullif(trim(p_invoice->>'description'),'') IS NULL THEN
    RAISE EXCEPTION 'Invoice number and description are required';
  END IF;

  UPDATE public.elitext_finance_invoices
  SET invoice_number=trim(p_invoice->>'invoice_number'),
      client_id=v_client,
      issue_date=(p_invoice->>'issue_date')::date,
      due_date=(p_invoice->>'due_date')::date,
      currency=v_currency,
      description=trim(p_invoice->>'description'),
      notes=nullif(trim(p_invoice->>'notes'),''),
      updated_by=auth.uid(),
      updated_at=now()
  WHERE organization_id=p_organization_id AND id=p_invoice_id AND status='Draft';

  DELETE FROM public.elitext_finance_invoice_lines
  WHERE organization_id=p_organization_id AND invoice_id=p_invoice_id;

  FOR v_line IN SELECT value FROM jsonb_array_elements(p_lines) LOOP
    v_no := v_no + 1;
    v_quantity := (v_line->>'quantity')::numeric;
    v_unit_price := (v_line->>'unit_price_cents')::bigint;
    v_discount := coalesce((v_line->>'discount_cents')::bigint,0);
    v_tax_rate := coalesce((v_line->>'tax_rate')::numeric,0);
    v_word_count := nullif(v_line->>'word_count','')::integer;
    IF v_quantity<=0 OR v_unit_price<0 OR v_discount<0 OR v_tax_rate<0 OR v_tax_rate>100
       OR nullif(trim(v_line->>'description'),'') IS NULL
       OR length(trim(v_line->>'description'))>500
       OR (v_word_count IS NOT NULL AND v_word_count<1) THEN
      RAISE EXCEPTION 'Invalid invoice line %',v_no;
    END IF;
    v_gross := round(v_quantity*v_unit_price)::bigint;
    IF v_discount>v_gross THEN RAISE EXCEPTION 'Invoice line % discount exceeds its gross amount',v_no; END IF;
    INSERT INTO public.elitext_finance_invoice_lines(
      organization_id,invoice_id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate,word_count,created_by
    ) VALUES (
      p_organization_id,p_invoice_id,v_no,trim(v_line->>'description'),v_quantity,v_unit_price,v_discount,v_tax_rate,v_word_count,auth.uid()
    );
  END LOOP;

  SELECT * INTO v_invoice FROM public.elitext_finance_invoices
  WHERE organization_id=p_organization_id AND id=p_invoice_id;

  RETURN jsonb_build_object(
    'id',v_invoice.id,
    'version',v_invoice.version,
    'subtotal_cents',v_invoice.subtotal_cents,
    'tax_cents',v_invoice.tax_cents,
    'total_cents',v_invoice.total_cents
  );
END;
$$;

REVOKE ALL ON FUNCTION public.elitext_replace_draft_invoice_lines(uuid,uuid,bigint,jsonb,jsonb) FROM PUBLIC,anon;
GRANT EXECUTE ON FUNCTION public.elitext_replace_draft_invoice_lines(uuid,uuid,bigint,jsonb,jsonb) TO authenticated;


CREATE OR REPLACE FUNCTION private.elitext_submit_order_work(
 p_organization_id uuid,p_order_id uuid,p_pages_submitted numeric,p_writer_notes text,
 p_expected_order_version bigint,p_expected_workflow_version bigint
) RETURNS jsonb
LANGUAGE plpgsql SECURITY DEFINER
SET search_path=pg_catalog,public,pg_temp
AS $function$
declare v_order public.elitext_orders; v_workflow public.elitext_order_workflows; v_old_stage text;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501'; end if;
 if not exists(select 1 from public.elitext_memberships m where m.organization_id=p_organization_id and m.user_id=auth.uid() and m.active) then
  raise exception 'Active organisation membership required' using errcode='42501';
 end if;
 select * into v_order from public.elitext_orders where organization_id=p_organization_id and id=p_order_id for update;
 if not found then raise exception 'Order not found'; end if;
 select * into v_workflow from public.elitext_order_workflows where organization_id=p_organization_id and order_id=p_order_id for update;
 if not found then raise exception 'Order workflow not found'; end if;
 if v_workflow.assigned_to is distinct from auth.uid() and not public.elitext_has_permission(p_organization_id,'orders.update_stage') then
  raise exception 'Only the assigned writer or an order manager may submit work' using errcode='42501';
 end if;
 if v_order.version<>p_expected_order_version or v_workflow.version<>p_expected_workflow_version then
  raise exception 'Order changed on another device. Refresh before submitting.';
 end if;
 v_old_stage:=v_workflow.production_stage;
 if v_old_stage not in ('Not Started','Drafting','Editing','Revision') then raise exception 'This order is not at a stage that accepts a submission'; end if;
 -- Requested pages are an estimate. Actual delivered pages are determined by final content.
 if p_pages_submitted is null or p_pages_submitted<=0 then
  raise exception 'Submitted pages must be positive';
 end if;
 update public.elitext_orders set pages_submitted=p_pages_submitted,writer_notes=nullif(trim(coalesce(p_writer_notes,'')), ''),
  submitted_at=now(),status='Submitted',updated_by=auth.uid()
 where organization_id=p_organization_id and id=p_order_id returning * into v_order;
 update public.elitext_order_workflows set production_stage='Quality Review',version=version+1,updated_at=now()
 where organization_id=p_organization_id and order_id=p_order_id returning * into v_workflow;
 insert into public.elitext_order_workflow_events(organization_id,order_id,event_type,from_value,to_value,workflow_version,actor_user_id)
 values(p_organization_id,p_order_id,'work_submitted',v_old_stage,'Quality Review',v_workflow.version,auth.uid());
 insert into public.elitext_order_activity(organization_id,order_id,event_type,detail,actor_id)
 values(p_organization_id,p_order_id,'work_submitted','Submitted '||p_pages_submitted||' pages. '||coalesce(nullif(trim(p_writer_notes),''),''),auth.uid());
 return jsonb_build_object('order',to_jsonb(v_order),'workflow',to_jsonb(v_workflow));
end;
$function$;

notify pgrst, 'reload schema';
