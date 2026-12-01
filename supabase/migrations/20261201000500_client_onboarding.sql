-- V3.11 private client onboarding and document collection.
create table if not exists public.elitext_onboarding_forms (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
  client_id uuid not null,
  token_hash text not null unique,
  status text not null default 'open' check (status in ('open','processing','used','revoked')),
  expires_at timestamptz not null,
  processing_at timestamptz,
  used_at timestamptz,
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  foreign key (organization_id,client_id) references public.elitext_clients(organization_id,id)
);
create index if not exists ix_elitext_onboarding_forms_client
  on public.elitext_onboarding_forms(organization_id,client_id,created_at desc);
create index if not exists ix_elitext_onboarding_forms_expiry
  on public.elitext_onboarding_forms(status,expires_at);

create table if not exists public.elitext_onboarding_submissions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
  form_id uuid not null unique references public.elitext_onboarding_forms(id),
  client_id uuid not null,
  payload jsonb not null,
  status text not null default 'pending' check (status in ('pending','approved','rejected')),
  submitted_at timestamptz not null default now(),
  reviewed_by uuid references auth.users(id),
  reviewed_at timestamptz,
  review_notes text,
  foreign key (organization_id,client_id) references public.elitext_clients(organization_id,id)
);
create index if not exists ix_elitext_onboarding_submissions_org
  on public.elitext_onboarding_submissions(organization_id,status,submitted_at desc);

create table if not exists public.elitext_onboarding_documents (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.elitext_organizations(id) on delete cascade,
  submission_id uuid not null references public.elitext_onboarding_submissions(id) on delete cascade,
  client_id uuid not null,
  storage_path text not null unique,
  original_name text not null,
  content_type text not null,
  size_bytes bigint not null check (size_bytes > 0 and size_bytes <= 10485760),
  created_at timestamptz not null default now(),
  foreign key (organization_id,client_id) references public.elitext_clients(organization_id,id)
);
create index if not exists ix_elitext_onboarding_documents_submission
  on public.elitext_onboarding_documents(organization_id,submission_id);

alter table public.elitext_onboarding_forms enable row level security;
alter table public.elitext_onboarding_submissions enable row level security;
alter table public.elitext_onboarding_documents enable row level security;

create policy "onboarding forms owner admin select" on public.elitext_onboarding_forms
for select to authenticated using (exists (
  select 1 from public.elitext_memberships m where m.organization_id=elitext_onboarding_forms.organization_id
    and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
));
create policy "onboarding forms owner admin insert" on public.elitext_onboarding_forms
for insert to authenticated with check (created_by=auth.uid() and exists (
  select 1 from public.elitext_memberships m where m.organization_id=elitext_onboarding_forms.organization_id
    and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
));
create policy "onboarding forms owner admin update" on public.elitext_onboarding_forms
for update to authenticated using (exists (
  select 1 from public.elitext_memberships m where m.organization_id=elitext_onboarding_forms.organization_id
    and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
)) with check (exists (
  select 1 from public.elitext_memberships m where m.organization_id=elitext_onboarding_forms.organization_id
    and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
));

create policy "onboarding submissions owner admin select" on public.elitext_onboarding_submissions
for select to authenticated using (exists (
  select 1 from public.elitext_memberships m where m.organization_id=elitext_onboarding_submissions.organization_id
    and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
));
create policy "onboarding submissions owner admin update" on public.elitext_onboarding_submissions
for update to authenticated using (exists (
  select 1 from public.elitext_memberships m where m.organization_id=elitext_onboarding_submissions.organization_id
    and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
)) with check (exists (
  select 1 from public.elitext_memberships m where m.organization_id=elitext_onboarding_submissions.organization_id
    and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
));

create policy "onboarding documents owner admin select" on public.elitext_onboarding_documents
for select to authenticated using (exists (
  select 1 from public.elitext_memberships m where m.organization_id=elitext_onboarding_documents.organization_id
    and m.user_id=auth.uid() and m.active and m.role in ('owner','admin')
));

revoke all on public.elitext_onboarding_forms,public.elitext_onboarding_submissions,public.elitext_onboarding_documents from anon,authenticated;
grant select,insert,update on public.elitext_onboarding_forms to authenticated;
grant select,update on public.elitext_onboarding_submissions to authenticated;
grant select on public.elitext_onboarding_documents to authenticated;
grant all on public.elitext_onboarding_forms,public.elitext_onboarding_submissions,public.elitext_onboarding_documents to service_role;

insert into storage.buckets(id,name,public,file_size_limit,allowed_mime_types)
values (
  'elitext-client-documents','elitext-client-documents',false,10485760,
  array['application/pdf','image/jpeg','image/png','application/vnd.openxmlformats-officedocument.wordprocessingml.document']
)
on conflict (id) do update set public=false,file_size_limit=10485760,
  allowed_mime_types=excluded.allowed_mime_types;
