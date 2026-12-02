-- Elitext V14 live schema verification
-- Run in Supabase SQL Editor after applying migrations 00100 through 01100.
-- Read-only: this query does not insert, update, delete, or expose business records.

with required_tables(table_name, migration, required_columns) as (
  values
    ('elitext_organizations', '20261201000100', array['id','name']::text[]),
    ('elitext_memberships', '20261201000100', array['organization_id','user_id','role','active']::text[]),
    ('elitext_sync_events', '20261201000100', array['event_id','organization_id','created_at']::text[]),
    ('elitext_local_id_map', '20261201000200', array['organization_id','device_id','entity_type','local_id','cloud_id']::text[]),
    ('elitext_clients', '20261201000200', array['id','organization_id','version','updated_at','deleted_at']::text[]),
    ('elitext_services', '20261201000200', array['id','organization_id','version','updated_at','deleted_at']::text[]),
    ('elitext_leads', '20261201000200', array['id','organization_id','version','updated_at','deleted_at']::text[]),
    ('elitext_orders', '20261201000200', array['id','organization_id','version','updated_at','deleted_at']::text[]),
    ('elitext_devices', '20261201000800', array['organization_id','device_id','user_id','platform','device_name','last_seen_at','created_at']::text[]),
    ('elitext_order_events', '20261201000900', array['id','organization_id','order_id','event_type','order_version','actor_user_id','occurred_at']::text[]),
    ('elitext_member_permissions', '20261201001100', array['organization_id','user_id','permission','allowed','granted_by','updated_at']::text[]),
    ('elitext_order_workflows', '20261201001100', array['organization_id','order_id','assigned_to','assigned_by','production_stage','version','paused_from_stage','updated_at']::text[]),
    ('elitext_order_workflow_events', '20261201001100', array['id','organization_id','order_id','event_type','from_value','to_value','workflow_version','actor_user_id','occurred_at']::text[])
),
table_results as (
  select
    r.table_name,
    r.migration,
    to_regclass('public.' || r.table_name) is not null as table_exists,
    coalesce(c.relrowsecurity, false) as rls_enabled,
    array(
      select required_column
      from unnest(r.required_columns) as required_column
      where not exists (
        select 1
        from information_schema.columns ic
        where ic.table_schema = 'public'
          and ic.table_name = r.table_name
          and ic.column_name = required_column
      )
      order by required_column
    ) as missing_columns
  from required_tables r
  left join pg_class c on c.oid = to_regclass('public.' || r.table_name)
),
required_functions(function_name, signature, migration) as (
  values
    ('elitext_has_permission', 'public.elitext_has_permission(uuid,text)', '20261201001100'),
    ('elitext_is_org_admin', 'public.elitext_is_org_admin(uuid)', '20261201001100'),
    ('elitext_assign_order', 'public.elitext_assign_order(uuid,uuid,uuid,bigint)', '20261201001100'),
    ('elitext_update_order_stage', 'public.elitext_update_order_stage(uuid,uuid,text,bigint)', '20261201001100')
)
select
  'TABLE' as object_type,
  table_name as object_name,
  migration,
  table_exists as exists,
  rls_enabled,
  missing_columns
from table_results
union all
select
  'FUNCTION' as object_type,
  function_name as object_name,
  migration,
  to_regprocedure(signature) is not null as exists,
  null::boolean as rls_enabled,
  array[]::text[] as missing_columns
from required_functions
order by object_type, object_name;
