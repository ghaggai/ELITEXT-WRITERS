create table if not exists public.elitext_member_profiles (
 organization_id uuid not null,
 user_id uuid not null,
 display_name text not null check(length(trim(display_name)) between 1 and 100),
 updated_by uuid not null references auth.users(id),
 updated_at timestamptz not null default now(),
 primary key(organization_id,user_id),
 foreign key(organization_id,user_id) references public.elitext_memberships(organization_id,user_id) on delete cascade
);
alter table public.elitext_member_profiles enable row level security;
create policy member_profiles_read on public.elitext_member_profiles for select to authenticated using (
 exists(select 1 from public.elitext_memberships m where m.organization_id=elitext_member_profiles.organization_id and m.user_id=auth.uid() and m.active)
);
create policy member_profiles_manage on public.elitext_member_profiles for all to authenticated using (
 public.elitext_is_org_admin(organization_id)
) with check (public.elitext_is_org_admin(organization_id) and updated_by=auth.uid());
revoke all on public.elitext_member_profiles from anon,authenticated;
grant select,insert,update on public.elitext_member_profiles to authenticated;
