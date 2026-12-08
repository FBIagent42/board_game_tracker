-- Search the expansion catalog through the existing game-name GIN index.
create or replace function public.search_expansions(p_query text)
returns table (
  game_id bigint,
  name text,
  year_published integer,
  is_expansion boolean
)
language plpgsql
stable
set search_path = pg_catalog, public
as $$
declare
  v_terms text;
  v_query text;
begin
  v_terms := btrim(regexp_replace(coalesce(p_query, ''), '[^[:alnum:]]+', ' ', 'g'));
  if v_terms = '' then
    return;
  end if;

  -- Prefix-match each term as the user types, while keeping punctuation out
  -- of to_tsquery's syntax.
  v_query := regexp_replace(v_terms, '[[:space:]]+', ':* & ', 'g') || ':*';
  return query
    select g.game_id, g.name, g.year_published, g.is_expansion
    from public.game as g
    where g.is_expansion is true
      and to_tsvector('simple', g.name) @@ to_tsquery('simple', v_query)
    order by g.name
    limit 20;
end;
$$;

revoke all on function public.search_expansions(text) from public, anon;
grant execute on function public.search_expansions(text) to authenticated;

notify pgrst, 'reload schema';
