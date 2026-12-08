-- Let the random catalog picker distinguish exact player counts from games
-- whose player range merely includes the requested count.
drop function if exists public.random_catalog_game(text, text, text[], text[], integer, integer, bigint[], integer);

create or replace function public.random_catalog_game(
  p_name_query text default null,
  p_expansion_filter text default 'all',
  p_categories text[] default '{}'::text[],
  p_mechanics text[] default '{}'::text[],
  p_player_count integer default null,
  p_player_count_mode text default 'supports',
  p_max_playtime integer default null,
  p_excluded_game_ids bigint[] default '{}'::bigint[],
  p_candidate_limit integer default 12
)
returns setof public.game
language plpgsql
volatile
security invoker
set search_path = pg_catalog, public
as $$
begin
  if p_expansion_filter not in ('all', 'base', 'expansions') then
    raise exception 'Choose a valid expansion filter.';
  end if;
  if p_player_count is not null and p_player_count not between 1 and 30 then
    raise exception 'Choose a player count between 1 and 30.';
  end if;
  if p_player_count_mode not in ('supports', 'exact') then
    raise exception 'Choose a valid player count mode.';
  end if;
  if p_max_playtime is not null and p_max_playtime not between 1 and 1440 then
    raise exception 'Choose a play time between 1 and 1440 minutes.';
  end if;
  if p_candidate_limit not between 1 and 30 then
    raise exception 'Candidate limit must be between 1 and 30.';
  end if;

  return query
  select g.*
  from public.game as g
  where (nullif(btrim(p_name_query), '') is null or g.name ilike '%' || btrim(p_name_query) || '%')
    and (p_expansion_filter = 'all'
      or g.is_expansion is null
      or (p_expansion_filter = 'base' and g.is_expansion is false)
      or (p_expansion_filter = 'expansions' and g.is_expansion is true))
    and (p_player_count is null
      or g.min_players is null
      or g.max_players is null
      or (p_player_count_mode = 'exact'
        and g.min_players = p_player_count
        and g.max_players = p_player_count)
      or (p_player_count_mode = 'supports'
        and g.min_players <= p_player_count
        and g.max_players >= p_player_count))
    and (p_max_playtime is null
      or coalesce(g.community_max_playtime, g.manufacturer_playtime, g.community_min_playtime) is null
      or coalesce(g.community_max_playtime, g.manufacturer_playtime, g.community_min_playtime) <= p_max_playtime)
    and (coalesce(cardinality(p_categories), 0) = 0
      or exists (
        select 1 from public.game_subcategory as category
        where category.game_id = g.game_id and category.subcategory_name = any(p_categories)
      )
      or not exists (
        select 1 from public.game_subcategory as known_category where known_category.game_id = g.game_id
      ))
    and (coalesce(cardinality(p_mechanics), 0) = 0
      or exists (
        select 1 from public.game_mechanic as mechanic
        where mechanic.game_id = g.game_id and mechanic.mechanic_name = any(p_mechanics)
      )
      or not exists (
        select 1 from public.game_mechanic as known_mechanic where known_mechanic.game_id = g.game_id
      ))
    and not (g.game_id = any(coalesce(p_excluded_game_ids, '{}'::bigint[])))
  order by random()
  limit p_candidate_limit;
end;
$$;

revoke all on function public.random_catalog_game(text, text, text[], text[], integer, text, integer, bigint[], integer) from public, anon;
grant execute on function public.random_catalog_game(text, text, text[], text[], integer, text, integer, bigint[], integer) to authenticated;

notify pgrst, 'reload schema';
