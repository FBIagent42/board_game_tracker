-- Allow one expansion to be linked to multiple base games while preserving existing links.
alter table public.user_expansion_base_game
  drop constraint if exists user_expansion_base_game_pkey;

alter table public.user_expansion_base_game
  add constraint user_expansion_base_game_pkey
  primary key (user_id, expansion_game_id, base_game_id);

drop function if exists public.set_expansion_base_game(bigint, bigint);

create or replace function public.set_expansion_base_game_link(
  p_expansion_game_id bigint,
  p_base_game_id bigint,
  p_linked boolean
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
    raise exception 'Choose a base game.';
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

  if p_linked then
    insert into public.user_expansion_base_game(user_id, expansion_game_id, base_game_id)
    values (v_user_id, p_expansion_game_id, p_base_game_id)
    on conflict (user_id, expansion_game_id, base_game_id) do nothing;
  else
    delete from public.user_expansion_base_game
    where user_id = v_user_id
      and expansion_game_id = p_expansion_game_id
      and base_game_id = p_base_game_id;
  end if;
end;
$$;

revoke all on function public.set_expansion_base_game_link(bigint, bigint, boolean) from public, anon;
grant execute on function public.set_expansion_base_game_link(bigint, bigint, boolean) to authenticated;

notify pgrst, 'reload schema';
