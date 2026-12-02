ALTER TABLE public.elitext_finance_suppliers
  ADD COLUMN IF NOT EXISTS supplier_code text,
  ADD COLUMN IF NOT EXISTS contact_name text,
  ADD COLUMN IF NOT EXISTS kra_pin text,
  ADD COLUMN IF NOT EXISTS currency text NOT NULL DEFAULT 'KES',
  ADD COLUMN IF NOT EXISTS payment_terms_days integer NOT NULL DEFAULT 30,
  ADD COLUMN IF NOT EXISTS version bigint NOT NULL DEFAULT 1,
  ADD COLUMN IF NOT EXISTS updated_by uuid;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.elitext_finance_suppliers'::regclass AND conname='elitext_finance_suppliers_currency_check') THEN
    ALTER TABLE public.elitext_finance_suppliers ADD CONSTRAINT elitext_finance_suppliers_currency_check CHECK (currency = ANY (ARRAY['KES','USD','GBP','EUR']));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.elitext_finance_suppliers'::regclass AND conname='elitext_finance_suppliers_terms_check') THEN
    ALTER TABLE public.elitext_finance_suppliers ADD CONSTRAINT elitext_finance_suppliers_terms_check CHECK (payment_terms_days BETWEEN 0 AND 3650);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.elitext_finance_suppliers'::regclass AND conname='elitext_finance_suppliers_version_check') THEN
    ALTER TABLE public.elitext_finance_suppliers ADD CONSTRAINT elitext_finance_suppliers_version_check CHECK (version > 0);
  END IF;
END $$;

CREATE UNIQUE INDEX IF NOT EXISTS ux_elitext_finance_suppliers_org_code
  ON public.elitext_finance_suppliers(organization_id,supplier_code)
  WHERE supplier_code IS NOT NULL AND btrim(supplier_code)<>'';

CREATE OR REPLACE FUNCTION public.elitext_touch_supplier_version()
RETURNS trigger
LANGUAGE plpgsql
SET search_path=public
AS $$
BEGIN
  NEW.version := OLD.version + 1;
  NEW.updated_at := now();
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_elitext_supplier_version ON public.elitext_finance_suppliers;
CREATE TRIGGER trg_elitext_supplier_version
BEFORE UPDATE ON public.elitext_finance_suppliers
FOR EACH ROW EXECUTE FUNCTION public.elitext_touch_supplier_version();

DROP POLICY IF EXISTS finance_suppliers_update ON public.elitext_finance_suppliers;
CREATE POLICY finance_suppliers_update ON public.elitext_finance_suppliers
FOR UPDATE TO authenticated
USING (public.elitext_has_permission(organization_id,'finance.manage'))
WITH CHECK (public.elitext_has_permission(organization_id,'finance.manage') AND updated_by=auth.uid());

ALTER TABLE public.elitext_finance_expenses
  ADD COLUMN IF NOT EXISTS paid_from text,
  ADD COLUMN IF NOT EXISTS paid_at timestamptz,
  ADD COLUMN IF NOT EXISTS payment_reference text,
  ADD COLUMN IF NOT EXISTS paid_by uuid,
  ADD COLUMN IF NOT EXISTS cancelled_at timestamptz,
  ADD COLUMN IF NOT EXISTS cancel_reason text,
  ADD COLUMN IF NOT EXISTS cancelled_by uuid;

ALTER TABLE public.elitext_finance_expenses
  DROP CONSTRAINT IF EXISTS elitext_finance_expenses_status_check;
ALTER TABLE public.elitext_finance_expenses
  ADD CONSTRAINT elitext_finance_expenses_status_check
  CHECK (status = ANY (ARRAY['Recorded','Approved','Rejected','Paid','Cancelled']));

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.elitext_finance_expenses'::regclass AND conname='elitext_finance_expenses_paid_fields_check') THEN
    ALTER TABLE public.elitext_finance_expenses ADD CONSTRAINT elitext_finance_expenses_paid_fields_check
      CHECK (status <> 'Paid' OR (paid_from IS NOT NULL AND btrim(paid_from)<>'' AND paid_at IS NOT NULL AND payment_reference IS NOT NULL AND btrim(payment_reference)<>'' AND paid_by IS NOT NULL));
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conrelid='public.elitext_finance_expenses'::regclass AND conname='elitext_finance_expenses_cancel_fields_check') THEN
    ALTER TABLE public.elitext_finance_expenses ADD CONSTRAINT elitext_finance_expenses_cancel_fields_check
      CHECK (status <> 'Cancelled' OR (cancelled_at IS NOT NULL AND cancelled_by IS NOT NULL));
  END IF;
END $$;

DROP POLICY IF EXISTS finance_expenses_payment_update ON public.elitext_finance_expenses;
CREATE POLICY finance_expenses_payment_update ON public.elitext_finance_expenses
FOR UPDATE TO authenticated
USING (status IN ('Approved','Paid') AND public.elitext_has_permission(organization_id,'finance.manage'))
WITH CHECK (status='Paid' AND paid_from IS NOT NULL AND paid_at IS NOT NULL AND payment_reference IS NOT NULL AND paid_by=auth.uid() AND updated_by=auth.uid());

DROP POLICY IF EXISTS finance_expenses_cancel_update ON public.elitext_finance_expenses;
CREATE POLICY finance_expenses_cancel_update ON public.elitext_finance_expenses
FOR UPDATE TO authenticated
USING (status IN ('Recorded','Rejected','Cancelled') AND public.elitext_has_permission(organization_id,'finance.manage'))
WITH CHECK (status='Cancelled' AND cancelled_at IS NOT NULL AND cancelled_by=auth.uid() AND updated_by=auth.uid());

CREATE INDEX IF NOT EXISTS ix_elitext_finance_expenses_status_updated
  ON public.elitext_finance_expenses(organization_id,status,updated_at DESC);
