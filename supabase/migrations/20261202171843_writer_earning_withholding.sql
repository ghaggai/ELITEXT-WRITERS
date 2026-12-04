alter table public.elitext_writer_earnings
 add column if not exists wht_cents bigint not null default 0 check(wht_cents>=0);
alter table public.elitext_writer_earnings
 add constraint elitext_writer_earnings_net_nonnegative check(wht_cents<=gross_cents+bonus_cents);
