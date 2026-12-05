-- Payment sync failed with "permission denied for table elitext_admin_audit_events":
-- the trigger ran as the calling user, who has SELECT-only on the audit table.
-- Run the trigger as owner so audit rows can be written without granting INSERT to authenticated.
alter function public.elitext_refresh_invoice_payment_status() security definer;
alter function public.elitext_refresh_invoice_payment_status() set search_path = public, pg_temp;
revoke all on function public.elitext_refresh_invoice_payment_status() from public, anon, authenticated;
