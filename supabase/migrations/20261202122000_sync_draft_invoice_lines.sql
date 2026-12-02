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
    IF v_quantity<=0 OR v_unit_price<0 OR v_discount<0 OR v_tax_rate<0 OR v_tax_rate>100
       OR nullif(trim(v_line->>'description'),'') IS NULL
       OR length(trim(v_line->>'description'))>500 THEN
      RAISE EXCEPTION 'Invalid invoice line %',v_no;
    END IF;
    v_gross := round(v_quantity*v_unit_price)::bigint;
    IF v_discount>v_gross THEN RAISE EXCEPTION 'Invoice line % discount exceeds its gross amount',v_no; END IF;
    INSERT INTO public.elitext_finance_invoice_lines(
      organization_id,invoice_id,line_no,description,quantity,unit_price_cents,discount_cents,tax_rate,created_by
    ) VALUES (
      p_organization_id,p_invoice_id,v_no,trim(v_line->>'description'),v_quantity,v_unit_price,v_discount,v_tax_rate,auth.uid()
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
