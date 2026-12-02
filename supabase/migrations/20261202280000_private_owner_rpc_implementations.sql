create schema if not exists private;
revoke all on schema private from public, anon;
grant usage on schema private to authenticated;

alter function public.elitext_record_owner_distribution(uuid,date,bigint,bigint,text,text,text,text) set schema private;
alter function public.elitext_import_owner_distribution(uuid,text,integer,uuid,date,bigint,bigint,bigint,text,text,text,text,uuid) set schema private;
alter function public.elitext_link_owner_distribution_journal(uuid,uuid,uuid) set schema private;

alter function private.elitext_record_owner_distribution(uuid,date,bigint,bigint,text,text,text,text)
 set search_path = pg_catalog, public, pg_temp;
alter function private.elitext_import_owner_distribution(uuid,text,integer,uuid,date,bigint,bigint,bigint,text,text,text,text,uuid)
 set search_path = pg_catalog, public, pg_temp;
alter function private.elitext_link_owner_distribution_journal(uuid,uuid,uuid)
 set search_path = pg_catalog, public, pg_temp;

create function public.elitext_record_owner_distribution(
 p_organization_id uuid,p_date date,p_gross_cents bigint,p_wht_cents bigint,p_currency text,
 p_paid_from text,p_reference text,p_note text
) returns jsonb language sql security invoker
set search_path=pg_catalog,public,private,pg_temp
as $$ select private.elitext_record_owner_distribution(p_organization_id,p_date,p_gross_cents,p_wht_cents,p_currency,p_paid_from,p_reference,p_note) $$;

create function public.elitext_import_owner_distribution(
 p_organization_id uuid,p_source_device_id text,p_source_local_id integer,p_owner_user_id uuid,
 p_date date,p_gross_cents bigint,p_wht_cents bigint,p_net_cents bigint,p_currency text,
 p_paid_from text,p_reference text,p_note text,p_recorded_by uuid
) returns uuid language sql security invoker
set search_path=pg_catalog,public,private,pg_temp
as $$ select private.elitext_import_owner_distribution(p_organization_id,p_source_device_id,p_source_local_id,p_owner_user_id,p_date,p_gross_cents,p_wht_cents,p_net_cents,p_currency,p_paid_from,p_reference,p_note,p_recorded_by) $$;

create function public.elitext_link_owner_distribution_journal(
 p_organization_id uuid,p_distribution_id uuid,p_journal_id uuid
) returns void language sql security invoker
set search_path=pg_catalog,public,private,pg_temp
as $$ select private.elitext_link_owner_distribution_journal(p_organization_id,p_distribution_id,p_journal_id) $$;

revoke all on function public.elitext_record_owner_distribution(uuid,date,bigint,bigint,text,text,text,text) from public,anon;
revoke all on function public.elitext_import_owner_distribution(uuid,text,integer,uuid,date,bigint,bigint,bigint,text,text,text,text,uuid) from public,anon;
revoke all on function public.elitext_link_owner_distribution_journal(uuid,uuid,uuid) from public,anon;
grant execute on function public.elitext_record_owner_distribution(uuid,date,bigint,bigint,text,text,text,text) to authenticated;
grant execute on function public.elitext_import_owner_distribution(uuid,text,integer,uuid,date,bigint,bigint,bigint,text,text,text,text,uuid) to authenticated;
grant execute on function public.elitext_link_owner_distribution_journal(uuid,uuid,uuid) to authenticated;