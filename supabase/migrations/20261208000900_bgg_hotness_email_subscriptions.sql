create table if not exists public.bgg_hotness_subscriptions (
  user_id bigint primary key references public."user"(user_id) on delete cascade,
  email text not null check (char_length(btrim(email)) between 3 and 320),
  subscribed_at timestamptz not null default now(),
  last_sent_on date
);

alter table public.bgg_hotness_subscriptions enable row level security;
revoke all on table public.bgg_hotness_subscriptions from anon;
grant select, insert, update, delete on table public.bgg_hotness_subscriptions to authenticated;
grant all on table public.bgg_hotness_subscriptions to service_role;

drop policy if exists user_owns_bgg_hotness_subscription on public.bgg_hotness_subscriptions;
create policy user_owns_bgg_hotness_subscription
  on public.bgg_hotness_subscriptions for all to authenticated
  using (user_id = (select public.current_app_user_id()))
  with check (user_id = (select public.current_app_user_id()));
