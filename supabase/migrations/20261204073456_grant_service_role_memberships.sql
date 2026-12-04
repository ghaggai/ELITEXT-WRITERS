-- Member provisioning (Edge Function) reads and upserts memberships with the service role.
grant select, insert, update on public.elitext_memberships to service_role;
