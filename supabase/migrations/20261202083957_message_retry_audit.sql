-- V3.11 explicit, audited manual retry support. Unknown provider outcomes are never retried.
alter table public.elitext_message_queue add column if not exists last_retry_at timestamptz;
alter table public.elitext_message_queue add column if not exists last_retry_by uuid references auth.users(id);
