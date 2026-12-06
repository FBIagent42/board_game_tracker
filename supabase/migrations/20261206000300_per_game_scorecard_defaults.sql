-- Allow each user to override their collection-wide scorecard default per game.
create table if not exists public.user_game_scorecard_default (
  user_id bigint not null references public."user"(user_id) on delete cascade,
  game_id bigint not null references public.game(game_id) on delete cascade,
  scorecard_id bigint not null,
  primary key (user_id, game_id),
  foreign key (user_id, scorecard_id)
    references public.scorecard(user_id, scorecard_id) on delete cascade
);

alter table public.user_game_scorecard_default enable row level security;
drop policy if exists user_owns_game_scorecard_defaults on public.user_game_scorecard_default;
create policy user_owns_game_scorecard_defaults on public.user_game_scorecard_default
  for all to authenticated
  using (user_id = (select public.current_app_user_id()))
  with check (user_id = (select public.current_app_user_id()));

revoke all on table public.user_game_scorecard_default from anon;
grant select, insert, update, delete on table public.user_game_scorecard_default to authenticated;

notify pgrst, 'reload schema';
