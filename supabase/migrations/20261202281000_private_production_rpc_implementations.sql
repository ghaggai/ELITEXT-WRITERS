alter function public.elitext_assign_order(uuid,uuid,uuid,bigint) set schema private;
alter function public.elitext_update_order_stage(uuid,uuid,text,bigint) set schema private;
alter function public.elitext_submit_order_work(uuid,uuid,numeric,text,bigint,bigint) set schema private;
alter function public.elitext_review_order_work(uuid,uuid,text,numeric,text,bigint,bigint) set schema private;

alter function private.elitext_assign_order(uuid,uuid,uuid,bigint) set search_path=pg_catalog,public,pg_temp;
alter function private.elitext_update_order_stage(uuid,uuid,text,bigint) set search_path=pg_catalog,public,pg_temp;
alter function private.elitext_submit_order_work(uuid,uuid,numeric,text,bigint,bigint) set search_path=pg_catalog,public,pg_temp;
alter function private.elitext_review_order_work(uuid,uuid,text,numeric,text,bigint,bigint) set search_path=pg_catalog,public,pg_temp;

create function public.elitext_assign_order(p_organization_id uuid,p_order_id uuid,p_assigned_to uuid,p_expected_version bigint)
returns public.elitext_order_workflows language sql security invoker
set search_path=pg_catalog,public,private,pg_temp
as $$ select private.elitext_assign_order(p_organization_id,p_order_id,p_assigned_to,p_expected_version) $$;

create function public.elitext_update_order_stage(p_organization_id uuid,p_order_id uuid,p_stage text,p_expected_version bigint)
returns public.elitext_order_workflows language sql security invoker
set search_path=pg_catalog,public,private,pg_temp
as $$ select private.elitext_update_order_stage(p_organization_id,p_order_id,p_stage,p_expected_version) $$;

create function public.elitext_submit_order_work(p_organization_id uuid,p_order_id uuid,p_pages_submitted numeric,p_writer_notes text,p_expected_order_version bigint,p_expected_workflow_version bigint)
returns jsonb language sql security invoker
set search_path=pg_catalog,public,private,pg_temp
as $$ select private.elitext_submit_order_work(p_organization_id,p_order_id,p_pages_submitted,p_writer_notes,p_expected_order_version,p_expected_workflow_version) $$;

create function public.elitext_review_order_work(p_organization_id uuid,p_order_id uuid,p_decision text,p_pages_approved numeric,p_note text,p_expected_order_version bigint,p_expected_workflow_version bigint)
returns jsonb language sql security invoker
set search_path=pg_catalog,public,private,pg_temp
as $$ select private.elitext_review_order_work(p_organization_id,p_order_id,p_decision,p_pages_approved,p_note,p_expected_order_version,p_expected_workflow_version) $$;

revoke all on function public.elitext_assign_order(uuid,uuid,uuid,bigint) from public,anon;
revoke all on function public.elitext_update_order_stage(uuid,uuid,text,bigint) from public,anon;
revoke all on function public.elitext_submit_order_work(uuid,uuid,numeric,text,bigint,bigint) from public,anon;
revoke all on function public.elitext_review_order_work(uuid,uuid,text,numeric,text,bigint,bigint) from public,anon;
grant execute on function public.elitext_assign_order(uuid,uuid,uuid,bigint) to authenticated;
grant execute on function public.elitext_update_order_stage(uuid,uuid,text,bigint) to authenticated;
grant execute on function public.elitext_submit_order_work(uuid,uuid,numeric,text,bigint,bigint) to authenticated;
grant execute on function public.elitext_review_order_work(uuid,uuid,text,numeric,text,bigint,bigint) to authenticated;
notify pgrst, 'reload schema';
