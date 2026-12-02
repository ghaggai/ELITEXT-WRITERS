create or replace function public.elitext_link_owner_distribution_journal(
 p_organization_id uuid,p_distribution_id uuid,p_journal_id uuid
) returns void
language plpgsql security definer set search_path=public,pg_temp as $$
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 if not exists(select 1 from public.elitext_memberships m where m.organization_id=p_organization_id and m.user_id=auth.uid() and m.active) then
  raise exception 'Active organisation membership required' using errcode='42501';end if;
 if not public.elitext_has_permission(p_organization_id,'owner.manage') then raise exception 'Permission denied: owner.manage' using errcode='42501';end if;
 if not exists(select 1 from public.elitext_owner_distributions d where d.organization_id=p_organization_id and d.id=p_distribution_id) then
  raise exception 'Owner distribution not found';end if;
 if not exists(select 1 from public.elitext_accounting_journals j where j.organization_id=p_organization_id and j.id=p_journal_id and j.source='owner_distribution') then
  raise exception 'The linked journal must be an owner distribution journal';end if;
 update public.elitext_owner_distributions set journal_id=p_journal_id
 where organization_id=p_organization_id and id=p_distribution_id and journal_id is distinct from p_journal_id;
end;
$$;
revoke all on function public.elitext_link_owner_distribution_journal(uuid,uuid,uuid) from public,anon;
grant execute on function public.elitext_link_owner_distribution_journal(uuid,uuid,uuid) to authenticated;
