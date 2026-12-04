-- V14.0 production least-privilege hardening.
create unique index if not exists ux_elitext_writer_rates_effective
 on public.elitext_writer_rates
 (organization_id,writer_id,coalesce(service_id,'00000000-0000-0000-0000-000000000000'::uuid),effective_from);

create or replace function public.elitext_guard_task_reassignment()
returns trigger language plpgsql set search_path=public,pg_temp as $v14_task_guard$
begin
 if new.assignee_id is distinct from old.assignee_id
    and not public.elitext_has_permission(old.organization_id,'tasks.manage') then
  raise exception 'Permission denied: tasks.manage is required to reassign tasks' using errcode='42501';
 end if;
 if new.created_by is distinct from old.created_by then
  raise exception 'Task creator is immutable';
 end if;
 return new;
end $v14_task_guard$;
drop trigger if exists elitext_tasks_reassignment_guard on public.elitext_tasks;
create trigger elitext_tasks_reassignment_guard before update on public.elitext_tasks
 for each row execute function public.elitext_guard_task_reassignment();
revoke all on function public.elitext_guard_task_reassignment() from public,anon,authenticated;
