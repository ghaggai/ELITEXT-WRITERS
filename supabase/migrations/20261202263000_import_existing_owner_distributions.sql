create or replace function public.elitext_import_owner_distribution(
 p_organization_id uuid,p_source_device_id text,p_source_local_id integer,p_owner_user_id uuid,
 p_date date,p_gross_cents bigint,p_wht_cents bigint,p_net_cents bigint,p_currency text,
 p_paid_from text,p_reference text,p_note text,p_recorded_by uuid
) returns uuid
language plpgsql security definer set search_path=public,pg_temp as $$
declare v_id uuid;
begin
 if auth.uid() is null then raise exception 'Authentication required' using errcode='42501';end if;
 if not exists(select 1 from public.elitext_memberships m where m.organization_id=p_organization_id and m.user_id=auth.uid() and m.active) then
  raise exception 'Active organisation membership required' using errcode='42501';end if;
 if not public.elitext_has_permission(p_organization_id,'owner.manage') then raise exception 'Permission denied: owner.manage' using errcode='42501';end if;
 if not exists(select 1 from public.elitext_memberships m where m.organization_id=p_organization_id and m.user_id=p_recorded_by and m.active) then
  raise exception 'The original recorder is not an active organisation member; historical attribution was preserved.';end if;
 if p_gross_cents<=0 or p_wht_cents<0 or p_net_cents<=0 or p_gross_cents<>p_wht_cents+p_net_cents then
  raise exception 'Invalid historical owner distribution amounts';end if;
 if not exists(select 1 from public.elitext_owner_profiles p where p.organization_id=p_organization_id and p.user_id=p_owner_user_id) then
  raise exception 'Synchronise the owner profile before importing distributions';end if;
 insert into public.elitext_owner_distributions(organization_id,owner_user_id,distribution_date,gross_cents,wht_cents,net_cents,currency,paid_from,reference,note,recorded_by,source_device_id,source_local_id)
 values(p_organization_id,p_owner_user_id,p_date,p_gross_cents,p_wht_cents,p_net_cents,p_currency,p_paid_from,p_reference,p_note,p_recorded_by,p_source_device_id,p_source_local_id)
 on conflict(organization_id,source_device_id,source_local_id) do nothing returning id into v_id;
 if v_id is null then
  select id into v_id from public.elitext_owner_distributions where organization_id=p_organization_id and source_device_id=p_source_device_id and source_local_id=p_source_local_id;
 end if;
 return v_id;
end;
$$;
revoke all on function public.elitext_import_owner_distribution(uuid,text,integer,uuid,date,bigint,bigint,bigint,text,text,text,text,uuid) from public,anon;
grant execute on function public.elitext_import_owner_distribution(uuid,text,integer,uuid,date,bigint,bigint,bigint,text,text,text,text,uuid) to authenticated;
