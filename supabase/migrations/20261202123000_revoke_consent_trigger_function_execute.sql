-- Trigger-only function. It is invoked by PostgreSQL triggers and must not
-- be callable directly by anon or authenticated API clients.
REVOKE ALL ON FUNCTION public.elitext_log_consent_event() FROM PUBLIC,anon,authenticated;
