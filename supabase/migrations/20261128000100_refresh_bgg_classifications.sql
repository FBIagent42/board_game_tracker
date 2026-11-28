-- Discard the old CSV classifications. BGG will repopulate these from its
-- boardgamemechanic and boardgamecategory links as games are searched/imported.
delete from public.game_mechanic;
delete from public.mechanic;
delete from public.game_subcategory;
delete from public.subcategory;

-- Force the first post-reset search/import to request fresh BGG links even if
-- the game's scalar metadata had been checked recently.
update public.game set bgg_last_checked_at = null;
