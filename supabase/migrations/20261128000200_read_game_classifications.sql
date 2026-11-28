-- These are public catalog labels and game-to-label relationships.
alter table public.mechanic enable row level security;
alter table public.game_mechanic enable row level security;
alter table public.subcategory enable row level security;
alter table public.game_subcategory enable row level security;

drop policy if exists authenticated_read_mechanics on public.mechanic;
create policy authenticated_read_mechanics
  on public.mechanic for select to authenticated using (true);

drop policy if exists authenticated_read_game_mechanics on public.game_mechanic;
create policy authenticated_read_game_mechanics
  on public.game_mechanic for select to authenticated using (true);

drop policy if exists authenticated_read_subcategories on public.subcategory;
create policy authenticated_read_subcategories
  on public.subcategory for select to authenticated using (true);

drop policy if exists authenticated_read_game_subcategories on public.game_subcategory;
create policy authenticated_read_game_subcategories
  on public.game_subcategory for select to authenticated using (true);

grant select on public.mechanic, public.game_mechanic, public.subcategory, public.game_subcategory to authenticated;

notify pgrst, 'reload schema';
