-- Track expansions attached to a recorded base-game play.
create table if not exists public.play_expansion (
  user_id bigint not null,
  play_id bigint not null,
  expansion_game_id bigint not null references public.game(game_id) on delete cascade,
  primary key (user_id, play_id, expansion_game_id),
  foreign key (user_id, play_id)
    references public.play(user_id, play_id) on delete cascade
);

create index if not exists play_expansion_user_game_idx
  on public.play_expansion(user_id, expansion_game_id);

alter table public.play_expansion enable row level security;

drop policy if exists user_owns_play_expansion_rows on public.play_expansion;
create policy user_owns_play_expansion_rows on public.play_expansion
  for all to authenticated
  using (user_id = (select public.current_app_user_id()))
  with check (user_id = (select public.current_app_user_id()));

revoke all on table public.play_expansion from anon;
revoke insert, update, delete on table public.play_expansion from authenticated;
grant select on table public.play_expansion to authenticated;
grant all on table public.play_expansion to service_role;

-- Save the base game, scores, and selected expansions in one transaction.
create or replace function public.save_play_with_expansions(
  p_play_id bigint,
  p_game_id bigint,
  p_scorecard_id bigint,
  p_played_at timestamptz,
  p_participants jsonb,
  p_expansion_game_ids bigint[] default '{}'::bigint[]
)
returns bigint
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id bigint := public.current_app_user_id();
  v_saved_play_id bigint;
  v_expansion_count integer;
  v_unique_expansion_count integer;
begin
  if v_user_id is null then
    raise exception 'A signed-in application profile is required.';
  end if;
  if not exists (
    select 1 from public.game
    where game_id = p_game_id and is_expansion is false
  ) then
    raise exception 'Choose a base game. Expansions must be added to a base game.';
  end if;

  select count(*)::integer, count(distinct expansion_game_id)::integer
  into v_expansion_count, v_unique_expansion_count
  from unnest(coalesce(p_expansion_game_ids, '{}'::bigint[])) as requested(expansion_game_id);
  if v_expansion_count <> v_unique_expansion_count then
    raise exception 'An expansion can only be selected once.';
  end if;
  if exists (
    select 1
    from unnest(coalesce(p_expansion_game_ids, '{}'::bigint[])) as requested(expansion_game_id)
    left join public.game as expansion on expansion.game_id = requested.expansion_game_id
    where expansion.game_id is null
      or expansion.is_expansion is distinct from true
      or (
        not exists (
          select 1 from public.user_collection as collection
          where collection.user_id = v_user_id
            and collection.game_id = expansion.game_id
            and collection.own is true
        )
        and not (
          p_play_id is not null
          and exists (
            select 1 from public.play_expansion as existing
            where existing.user_id = v_user_id
              and existing.play_id = p_play_id
              and existing.expansion_game_id = expansion.game_id
          )
        )
      )
  ) then
    raise exception 'Every selected add-on must be a listed expansion.';
  end if;

  v_saved_play_id := public.save_play_with_scores(
    p_play_id, p_game_id, p_scorecard_id, p_played_at, p_participants
  );

  delete from public.play_expansion
  where user_id = v_user_id and play_id = v_saved_play_id;
  insert into public.play_expansion(user_id, play_id, expansion_game_id)
  select v_user_id, v_saved_play_id, requested.expansion_game_id
  from unnest(coalesce(p_expansion_game_ids, '{}'::bigint[])) as requested(expansion_game_id);

  return v_saved_play_id;
end;
$$;

revoke all on function public.save_play_with_expansions(bigint, bigint, bigint, timestamptz, jsonb, bigint[])
  from public, anon;
grant execute on function public.save_play_with_expansions(bigint, bigint, bigint, timestamptz, jsonb, bigint[])
  to authenticated;
revoke all on function public.save_play_with_scores(bigint, bigint, bigint, timestamptz, jsonb)
  from public, anon, authenticated;

notify pgrst, 'reload schema';
