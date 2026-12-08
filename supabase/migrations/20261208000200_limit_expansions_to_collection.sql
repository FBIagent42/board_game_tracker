-- Expansion discovery and new play attachments must stay within the user's collection.
drop function if exists public.search_expansions(text);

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
    raise exception 'Choose expansions from your collection.';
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
