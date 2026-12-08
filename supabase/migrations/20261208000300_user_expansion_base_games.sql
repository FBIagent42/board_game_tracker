-- Let each user connect an owned expansion to one owned base game.
create table if not exists public.user_expansion_base_game (
  user_id bigint not null references public."user"(user_id) on delete cascade,
  expansion_game_id bigint not null,
  base_game_id bigint not null,
  primary key (user_id, expansion_game_id),
  check (expansion_game_id <> base_game_id),
  foreign key (user_id, expansion_game_id)
    references public.user_collection(user_id, game_id) on delete cascade,
  foreign key (user_id, base_game_id)
    references public.user_collection(user_id, game_id) on delete cascade
);

create index if not exists user_expansion_base_game_base_idx
  on public.user_expansion_base_game(user_id, base_game_id);

alter table public.user_expansion_base_game enable row level security;
drop policy if exists user_owns_expansion_base_game_rows on public.user_expansion_base_game;
create policy user_owns_expansion_base_game_rows on public.user_expansion_base_game
  for all to authenticated
  using (user_id = (select public.current_app_user_id()))
  with check (user_id = (select public.current_app_user_id()));

revoke all on table public.user_expansion_base_game from anon;
revoke insert, update, delete on table public.user_expansion_base_game from authenticated;
grant select on table public.user_expansion_base_game to authenticated;
grant all on table public.user_expansion_base_game to service_role;

create or replace function public.set_expansion_base_game(
  p_expansion_game_id bigint,
  p_base_game_id bigint
)
returns void
language plpgsql
security definer
set search_path = pg_catalog, public
as $$
declare
  v_user_id bigint := public.current_app_user_id();
begin
  if v_user_id is null then
    raise exception 'A signed-in application profile is required.';
  end if;
  if not exists (
    select 1 from public.game
    where game_id = p_expansion_game_id and is_expansion is true
  ) then
    raise exception 'Choose an expansion.';
  end if;
  if not exists (
    select 1 from public.user_collection
    where user_id = v_user_id and game_id = p_expansion_game_id and own is true
  ) then
    raise exception 'The expansion must be in your collection.';
  end if;

  if p_base_game_id is null then
    delete from public.user_expansion_base_game
    where user_id = v_user_id and expansion_game_id = p_expansion_game_id;
    return;
  end if;

  if not exists (
    select 1 from public.game
    where game_id = p_base_game_id and is_expansion is false
  ) then
    raise exception 'Choose a base game.';
  end if;
  if not exists (
    select 1 from public.user_collection
    where user_id = v_user_id and game_id = p_base_game_id and own is true
  ) then
    raise exception 'The base game must be in your collection.';
  end if;

  insert into public.user_expansion_base_game(user_id, expansion_game_id, base_game_id)
  values (v_user_id, p_expansion_game_id, p_base_game_id)
  on conflict (user_id, expansion_game_id) do update
    set base_game_id = excluded.base_game_id;
end;
$$;

revoke all on function public.set_expansion_base_game(bigint, bigint) from public, anon;
grant execute on function public.set_expansion_base_game(bigint, bigint) to authenticated;

-- Require newly selected expansions to be linked to the play's base game.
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
          select 1 from public.user_expansion_base_game as link
          where link.user_id = v_user_id
            and link.expansion_game_id = expansion.game_id
            and link.base_game_id = p_game_id
        )
        and not (
          p_play_id is not null
          and exists (
            select 1
            from public.play_expansion as existing
            join public.play as prior_play
              on prior_play.user_id = existing.user_id and prior_play.play_id = existing.play_id
            where existing.user_id = v_user_id
              and existing.play_id = p_play_id
              and existing.expansion_game_id = expansion.game_id
              and prior_play.game_id = p_game_id
          )
        )
      )
  ) then
    raise exception 'Choose expansions linked to this base game.';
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

notify pgrst, 'reload schema';
