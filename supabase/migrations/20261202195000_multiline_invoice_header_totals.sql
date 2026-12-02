-- V14.0: multi-line invoice totals are derived from invoice lines.
-- The legacy header invariant subtotal = quantity * unit_price_cents is invalid
-- once an invoice contains multiple lines. The line rollup trigger calculates
-- subtotal/tax/total, and the issue guard verifies the header against those lines.
alter table public.elitext_finance_invoices
  drop constraint if exists elitext_finance_invoice_subtotal_check;
