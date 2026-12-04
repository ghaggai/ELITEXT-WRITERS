-- Restore the authenticated payment-trigger execution path without exposing the
-- invoice status helper to anonymous or unauthenticated callers.
-- The function remains SECURITY INVOKER, so invoice/payment RLS policies continue
-- to enforce the caller's organisation permissions.
revoke all on function public.elitext_refresh_invoice_financial_status(uuid,uuid,uuid) from public, anon;
grant execute on function public.elitext_refresh_invoice_financial_status(uuid,uuid,uuid) to authenticated;

notify pgrst, 'reload schema';
