# Weekly Project Progress

Progress summarized from the project commit history and work recorded in the project chat through **December 9, 2026**.

## November 16–22, 2026 — Project design and setup

- Set up the repository, README, and initial project log.
- Defined the project concept and documented the initial database design in an ERD.
- Compared hosting and database options and settled on Supabase for the application database.

## November 23–29, 2026 — Database and collection foundation

- Created the Supabase schema, added the initial BoardGameGeek game data, and imported the personal collection.
- Built the first website with collection display, username-based collection viewing, game search, and the ability to add games.
- Joined and cleaned the larger BGG rankings data with the existing games data; handled duplicate records and expansion metadata.
- Added BGG API enrichment and collection-import workflows, plus expansion filters.
- Added username/password account creation and sign-in, connected application users to Supabase Auth, and set up authorization policies.
- Populated game categories and mechanics and added collection and catalog filters for those classifications.
- Designed the players, plays, and scorecards data relationships.

## November 30–December 6, 2026 — Play tracking and page structure

- Added the Plays page and shared site navigation/sidebar structure.
- Added player creation and game detail views from the collection.
- Created scorecard templates with named scoring rows and a high-score or low-score winner rule.
- Built play creation and score entry, including participant selection, score totals, rankings, saving, editing, and deletion.
- Added collection-wide and per-game default scorecards and support for saving partially completed plays.

## December 7–8, 2026 — Statistics and expansion workflows

- Added a Stats page with overall and per-game views, player performance, play counts, activity by weekday and month, and BGG-imported play counts.
- Limited the Stats game filter to base games and added expansion play totals and a most-played-expansions ranking. Expansion stats are scoped to Overall or a selected base game with linked expansions.
- Added expansion selection to play creation, limited it to expansions in the user's collection, and changed it to a scrollable checkbox list that appears only when the selected base game has linked expansions.
- Added per-user expansion-to-base-game links managed from base-game collection details. One expansion can link to multiple base games; applied the Supabase migration while preserving existing links.
- Added the **Let fate decide** wheel to play setup. It spins through the user's base games and lets them accept the selected game or decline and spin again.
- Refined play and statistics page interfaces and fixed issues found during use.

## December 9, 2026 - Catalog refresh and repository cleanup

- Confirmed BGG provides categories, mechanics, and families, but no separate board-game theme field; removed the unused `theme` and `game_theme` tables from Supabase.
- Consolidated the Supabase setup into `supabase/schema.sql`, including Auth profile setup, row-level security, profile-picture storage, play and scorecard features, expansion links, and catalog functions; removed the separate migration files.
- Added a manual-only GitHub Actions workflow to refresh the full BGG game ID/name catalog and ranks from BGG's CSV dump. Existing game metadata is preserved, and missing catalog entries can be enriched by the app later.
- Updated the rank-sync job to use the BGG application token and moved scheduled automation into `automation/`.
- Removed unused local CSVs and one-off import, scraping, deduplication, and migration-runner scripts. Organized project history and the ERD under `docs/`.
- Moved the four app pages, browser assets, and public Supabase config into `site/`; added a root redirect so GitHub Pages continues to open the app at its existing URL.

