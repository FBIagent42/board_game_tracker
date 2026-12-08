-- Pick one random catalog game while applying the collection search and facet filters.
create or replace function public.random_catalog_game(
  p_name_query text default null,
  p_expansion_filter text default 'all',
  p_categories text[] default '{}'::text[],
  p_mechanics text[] default '{}'::text[]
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

  return query
  select g.*
  from public.game as g
  where (nullif(btrim(p_name_query), '') is null or g.name ilike '%' || btrim(p_name_query) || '%')
    and (p_expansion_filter = 'all'
      or (p_expansion_filter = 'base' and g.is_expansion is false)
      or (p_expansion_filter = 'expansions' and g.is_expansion is true))
    and (coalesce(cardinality(p_categories), 0) = 0 or exists (
      select 1 from public.game_subcategory as category
      where category.game_id = g.game_id and category.subcategory_name = any(p_categories)
    ))
    and (coalesce(cardinality(p_mechanics), 0) = 0 or exists (
      select 1 from public.game_mechanic as mechanic
      where mechanic.game_id = g.game_id and mechanic.mechanic_name = any(p_mechanics)
    ))
  order by random()
  limit 1;
end;
$$;

revoke all on function public.random_catalog_game(text, text, text[], text[]) from public, anon;
grant execute on function public.random_catalog_game(text, text, text[], text[]) to authenticated;

notify pgrst, 'reload schema';
