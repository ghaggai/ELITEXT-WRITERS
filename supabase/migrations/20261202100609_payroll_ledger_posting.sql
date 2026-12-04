create table if not exists public.elitext_payroll_run_journals (
 id uuid primary key default gen_random_uuid(),organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
 run_id uuid not null,journal_id uuid not null,posted_by uuid not null references auth.users(id),posted_at timestamptz not null default now(),
 unique(organization_id,run_id),unique(organization_id,journal_id),
 foreign key(organization_id,run_id) references public.elitext_payroll_runs(organization_id,id) on delete restrict,
 foreign key(organization_id,journal_id) references public.elitext_accounting_journals(organization_id,id) on delete restrict
);
alter table public.elitext_payroll_run_journals enable row level security;
create policy payroll_run_journals_read on public.elitext_payroll_run_journals for select to authenticated
 using(public.elitext_has_permission(organization_id,'payroll.view') or public.elitext_has_permission(organization_id,'payroll.prepare') or public.elitext_has_permission(organization_id,'accounting.view') or public.elitext_has_permission(organization_id,'accounting.post'));
create policy payroll_run_journals_insert on public.elitext_payroll_run_journals for insert to authenticated
 with check(public.elitext_has_permission(organization_id,'accounting.post') and posted_by=auth.uid());
revoke all on public.elitext_payroll_run_journals from anon,authenticated;
grant select,insert on public.elitext_payroll_run_journals to authenticated;

create or replace function public.elitext_post_payroll_to_ledger(p_organization_id uuid,p_run_id uuid)
returns uuid language plpgsql security invoker set search_path=public,pg_temp as $$
declare v_run public.elitext_payroll_runs;v_journal uuid;v_gross bigint;v_employer bigint;v_net bigint;v_paye bigint;v_nssf bigint;v_shif bigint;v_ahl bigint;v_nita bigint;v_lines jsonb:='[]'::jsonb;
begin
 if not public.elitext_has_permission(p_organization_id,'accounting.post') then raise exception 'Permission denied: accounting.post' using errcode='42501';end if;
 select * into v_run from public.elitext_payroll_runs where organization_id=p_organization_id and id=p_run_id and status in ('Approved','Paid');
 if not found then raise exception 'Payroll must be approved before posting to the ledger';end if;
 select id into v_journal from public.elitext_accounting_journals where organization_id=p_organization_id and source='payroll' and source_id=p_run_id::text;
 if v_journal is null then
  select coalesce(sum(gross_cents),0),coalesce(sum(nssf_employer_cents+ahl_employer_cents+nita_cents),0),
   coalesce(sum(net_cents),0),coalesce(sum(paye_cents),0),coalesce(sum(nssf_cents+nssf_employer_cents),0),
   coalesce(sum(shif_cents),0),coalesce(sum(ahl_cents+ahl_employer_cents),0),coalesce(sum(nita_cents),0)
  into v_gross,v_employer,v_net,v_paye,v_nssf,v_shif,v_ahl,v_nita
  from public.elitext_payroll_slips where organization_id=p_organization_id and run_id=p_run_id;
  if v_gross<=0 then raise exception 'Payroll run has no positive gross pay';end if;
  if v_gross>0 then v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_code','6000','debit_cents',v_gross,'credit_cents',0,'currency','KES','memo','Gross salaries'));end if;
  if v_employer>0 then v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_code','6010','debit_cents',v_employer,'credit_cents',0,'currency','KES','memo','Employer statutory costs'));end if;
  if v_net>0 then v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_code','2210','debit_cents',0,'credit_cents',v_net,'currency','KES','memo','Net salaries payable'));end if;
  if v_paye>0 then v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_code','2220','debit_cents',0,'credit_cents',v_paye,'currency','KES','memo','PAYE payable'));end if;
  if v_nssf>0 then v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_code','2230','debit_cents',0,'credit_cents',v_nssf,'currency','KES','memo','Employee and employer NSSF'));end if;
  if v_shif>0 then v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_code','2240','debit_cents',0,'credit_cents',v_shif,'currency','KES','memo','SHIF payable'));end if;
  if v_ahl>0 then v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_code','2250','debit_cents',0,'credit_cents',v_ahl,'currency','KES','memo','Employee and employer housing levy'));end if;
  if v_nita>0 then v_lines:=v_lines||jsonb_build_array(jsonb_build_object('account_code','2260','debit_cents',0,'credit_cents',v_nita,'currency','KES','memo','NITA payable'));end if;
  v_journal:=public.elitext_post_accounting_journal(p_organization_id,'PAY-'||v_run.period,to_date(v_run.period||'-01','YYYY-MM-DD'),'Payroll '||v_run.period,'KES',1,'payroll',p_run_id::text,v_lines);
 end if;
 insert into public.elitext_payroll_run_journals(organization_id,run_id,journal_id,posted_by)
 values(p_organization_id,p_run_id,v_journal,auth.uid()) on conflict(organization_id,run_id) do nothing;
 return v_journal;
end $$;
revoke all on function public.elitext_post_payroll_to_ledger(uuid,uuid) from public,anon;
grant execute on function public.elitext_post_payroll_to_ledger(uuid,uuid) to authenticated;
