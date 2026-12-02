-- V14.0 staff web access, first stage: read-only operational visibility.
-- Existing owner/admin policies continue to govern every write and sensitive action.
-- PostgreSQL permissive SELECT policies are additive; staff receive SELECT only.
do $$
declare
  v_table text;
begin
  foreach v_table in array array[
    'elitext_clients','elitext_services','elitext_leads','elitext_orders'
  ] loop
    execute format('drop policy if exists %I on public.%I',
      v_table || '_staff_select', v_table);
    execute format(
      'create policy %I on public.%I for select to authenticated using (
        exists (
          select 1 from public.elitext_memberships m
          where m.organization_id = %I.organization_id
            and m.user_id = auth.uid()
            and m.active = true
            and m.role = ''staff''
        )
      )',
      v_table || '_staff_select', v_table, v_table
    );
  end loop;
end $$;

-- Explicitly grant only row reads. The existing table-level write grants and
-- owner/admin RLS policies remain unchanged and continue to deny staff writes.
grant select on public.elitext_clients, public.elitext_services,
  public.elitext_leads, public.elitext_orders to authenticated;
