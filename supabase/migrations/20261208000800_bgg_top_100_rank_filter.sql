-- Store BGG's global ranks for the current top 100 and let search/random RPCs filter on them.
alter table public.game add column if not exists bgg_rank integer;
create index if not exists game_bgg_rank_idx on public.game(bgg_rank);

create or replace function public.sync_bgg_ranks(p_rows jsonb)
returns integer
language plpgsql
security invoker
set search_path = pg_catalog, public
as $$
declare
  updated_count integer;
begin
  if jsonb_typeof(p_rows) <> 'array' then
    raise exception 'Rank updates must be a JSON array.';
  end if;

  update public.game as game
  set bgg_rank = ranked.bgg_rank
  from jsonb_to_recordset(p_rows) as ranked(game_id bigint, bgg_rank integer)
  where game.game_id = ranked.game_id
    and ranked.bgg_rank is not null
    and ranked.bgg_rank >= 0;

  get diagnostics updated_count = row_count;
  return updated_count;
end;
$$;

revoke all on function public.sync_bgg_ranks(jsonb) from public, anon, authenticated;
grant execute on function public.sync_bgg_ranks(jsonb) to service_role;

update public.game as game
set bgg_rank = ranked.rank
from (values
  (224517, 1), (342942, 2), (161936, 3), (174430, 4), (397598, 5),
  (316554, 6), (233078, 7), (115746, 8), (167791, 9), (187645, 10),
  (162886, 11), (291457, 12), (220308, 13), (418059, 14), (338960, 15),
  (12333, 16), (84876, 17), (421006, 18), (182028, 19), (295770, 20),
  (193738, 21), (28720, 22), (246900, 23), (173346, 24), (167355, 25),
  (177736, 26), (169786, 27), (266507, 28), (312484, 29), (124361, 30),
  (341169, 31), (373106, 32), (205637, 33), (237182, 34), (164928, 35),
  (120677, 36), (192135, 37), (266192, 38), (251247, 39), (96848, 40),
  (321608, 41), (284378, 42), (521, 43), (365717, 44), (183394, 45),
  (390092, 46), (324856, 47), (199792, 48), (436217, 49), (366013, 50),
  (285774, 51), (414317, 52), (175914, 53), (247763, 54), (253344, 55),
  (256960, 56), (383179, 57), (3076, 58), (184267, 59), (314040, 60),
  (240980, 61), (295947, 62), (102794, 63), (367966, 64), (251661, 65),
  (31260, 66), (182874, 67), (231733, 68), (170216, 69), (161533, 70),
  (371942, 71), (380607, 72), (221107, 73), (337627, 74), (2651, 75),
  (126163, 76), (255984, 77), (216132, 78), (205059, 79), (413246, 80),
  (244521, 81), (266810, 82), (35677, 83), (124742, 84), (125153, 85),
  (200680, 86), (164153, 87), (366161, 88), (322289, 89), (276025, 90),
  (332772, 91), (277659, 92), (28143, 93), (209010, 94), (55690, 95),
  (284083, 96), (157354, 97), (391137, 98), (230802, 99), (359609, 100)
) as ranked(game_id, rank)
where game.game_id = ranked.game_id;

drop function if exists public.random_catalog_game(text, text, text[], text[], integer, text, integer, bigint[], integer);

create or replace function public.random_catalog_game(
  p_name_query text default null,
  p_expansion_filter text default 'all',
  p_categories text[] default '{}'::text[],
  p_mechanics text[] default '{}'::text[],
  p_player_count integer default null,
  p_player_count_mode text default 'supports',
  p_max_playtime integer default null,
  p_excluded_game_ids bigint[] default '{}'::bigint[],
  p_candidate_limit integer default 12,
  p_top100_only boolean default false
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
    and (not p_top100_only or g.bgg_rank between 1 and 100)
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

revoke all on function public.random_catalog_game(text, text, text[], text[], integer, text, integer, bigint[], integer, boolean) from public, anon;
grant execute on function public.random_catalog_game(text, text, text[], text[], integer, text, integer, bigint[], integer, boolean) to authenticated;

notify pgrst, 'reload schema';
