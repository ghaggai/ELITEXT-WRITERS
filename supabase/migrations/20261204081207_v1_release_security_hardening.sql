-- V1.0.0 release hardening:
-- 1. Keep the RLS permission evaluators SECURITY DEFINER, but move the privileged
-- implementation out of the API-exposed public schema.
-- 2. Keep the public function signatures used by existing policies and RPC callers,
-- as SECURITY INVOKER wrappers.
-- 3. Make auth.uid() stable per statement in policies to avoid per-row evaluation.

begin;

create schema if not exists private;
grant usage on schema private to authenticated, service_role;

create or replace function private.elitext_has_permission(p_org uuid, p_permission text)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select exists (
    select 1
    from public.elitext_memberships m
    where m.organization_id = p_org
      and m.user_id = auth.uid()
      and m.active
      and (
        m.role in ('owner', 'admin')
        or exists (
          select 1
          from public.elitext_member_permissions p
          where p.organization_id = m.organization_id
            and p.user_id = m.user_id
            and p.permission = p_permission
            and p.allowed
        )
      )
  );
$function$;

create or replace function private.elitext_is_org_admin(p_org uuid)
returns boolean
language sql
stable
security definer
set search_path = public, pg_temp
as $function$
  select exists (
    select 1
    from public.elitext_memberships m
    where m.organization_id = p_org
      and m.user_id = auth.uid()
      and m.active
      and m.role in ('owner', 'admin')
  );
$function$;

revoke all on function private.elitext_has_permission(uuid, text) from public, anon;
revoke all on function private.elitext_is_org_admin(uuid) from public, anon;
grant execute on function private.elitext_has_permission(uuid, text) to authenticated, service_role;
grant execute on function private.elitext_is_org_admin(uuid) to authenticated, service_role;

create or replace function public.elitext_has_permission(p_org uuid, p_permission text)
returns boolean
language sql
stable
security invoker
set search_path = public, pg_temp
as $function$
  select private.elitext_has_permission(p_org, p_permission);
$function$;

create or replace function public.elitext_is_org_admin(p_org uuid)
returns boolean
language sql
stable
security invoker
set search_path = public, pg_temp
as $function$
  select private.elitext_is_org_admin(p_org);
$function$;

revoke all on function public.elitext_has_permission(uuid, text) from public, anon;
revoke all on function public.elitext_is_org_admin(uuid) from public, anon;
grant execute on function public.elitext_has_permission(uuid, text) to authenticated, service_role;
grant execute on function public.elitext_is_org_admin(uuid) to authenticated, service_role;

-- ALTER POLICY preserves policy names, roles, permissive/restrictive mode and
-- the existing USING/WITH CHECK business rules. It only wraps unwrapped auth.uid().
do $policy_hardening$
declare
  p record;
  new_using text;
  new_check text;
  ddl text;
begin
  for p in
    select schemaname, tablename, policyname, cmd, qual, with_check
    from pg_policies
    where schemaname = 'public'
      and (
        coalesce(qual, '') ~* 'auth[.]uid[(][)]'
        or coalesce(with_check, '') ~* 'auth[.]uid[(][)]'
      )
  loop
    new_using := case
      when p.qual is null then null
      else regexp_replace(
        p.qual,
        '(?i)(?<!select )auth[.]uid[(][)]',
        '(select auth.uid())',
        'g'
      )
    end;
    new_check := case
      when p.with_check is null then null
      else regexp_replace(
        p.with_check,
        '(?i)(?<!select )auth[.]uid[(][)]',
        '(select auth.uid())',
        'g'
      )
    end;

    ddl := format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename);
    if new_using is distinct from p.qual
      and p.cmd in ('ALL', 'SELECT', 'UPDATE', 'DELETE')
      and new_using is not null then
      ddl := ddl || format(' using (%s)', new_using);
    end if;
    if new_check is distinct from p.with_check
      and p.cmd in ('ALL', 'INSERT', 'UPDATE')
      and new_check is not null then
      ddl := ddl || format(' with check (%s)', new_check);
    end if;

    if ddl <> format('alter policy %I on %I.%I', p.policyname, p.schemaname, p.tablename) then
      execute ddl;
    end if;
  end loop;
end;
$policy_hardening$;

commit;
