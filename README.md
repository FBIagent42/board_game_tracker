# Board Game Collection & Play Tracker

You can find the active board game tracker website [here](https://fbiagent42.github.io/board_game_tracker/).

## Project overview

Game Shelf is a board game collection and play tracker. It combines BoardGameGeek (BGG) game information with each user's collection, player roster, scorecards, and play history. Users can search the shared catalog, add games to their collection, record plays, and review personal statistics from a website that works on desktop and mobile.

The catalog grows as people use it: when a search or collection import finds a game with missing information, the app can fill in available details from BGG. Users can import a public BGG collection, manage their own game and expansion links, and keep their account profile up to date.

## Current database schema

The schema connects the shared game catalog to each user's collection and play records. It includes player rosters, reusable scorecard templates, per-game scorecard defaults, play results, linked expansions, and account profiles.

![Current Game Shelf Supabase schema](docs/pics/supabase-schema-znbjgksxbruwpwlrcvqk.png)

## System design

The website is a static GitHub Pages app. Supabase provides authentication, the database, and profile-picture storage. Supabase Edge Functions handle username sign-in and BGG requests. GitHub Actions update BGG ranks, refresh the full game catalog on demand, and send the daily BGG Hotness email.

```mermaid
flowchart LR
    Person([Player])

    subgraph Web[Game Shelf website]
        Pages[GitHub Pages app]
    end

    subgraph Supabase[Supabase]
        Auth[Supabase Auth]
        DB[(Game catalog, collections, plays, scorecards)]
        Storage[Profile pictures]
        Functions[Edge Functions]
    end

    BGG[BoardGameGeek API and rank dump]
    Actions[GitHub Actions]
    Gmail[Gmail SMTP]

    Person --> Pages
    Pages <--> Auth
    Pages <--> DB
    Pages <--> Storage
    Pages --> Functions
    Functions <--> DB
    Functions <--> BGG
    Actions <--> BGG
    Actions <--> DB
    Actions --> Gmail
```

## Current features

### Collection catalog

- Create an account and sign in with a username and password.
- Search the shared game catalog and see game pictures and available details.
- Fill in missing game details, categories, and mechanics from BGG as users search or import a public BGG collection.
- Add and remove games from a personal collection; sort and filter by game details, category, mechanic, expansion status, and BGG rank.
- Pick a random game from the catalog, apply available filters, and add the result to a collection.
- Link an expansion to one or more base games in the collection.

### Play tracking

- Keep a reusable roster of players.
- Create scorecard templates with named scoring rows and a highest-score or lowest-score winner rule.
- Choose collection-wide and per-game default scorecards.
- Record, edit, delete, and partially save plays with scores and selected expansions.
- Use the **Let fate decide** wheel to choose a base game from the collection.

### Statistics and profiles

- Review overall or per-game play counts, player results, average scores, play activity, and expansion use.
- Manage username, email, password, and profile picture through account settings.
- Opt in to a daily email with BGG's Hotness games.

## Future features

- Add collection-specific notes such as acquisition date, price, edition, condition, and storage location.
- Add play details such as location, session notes, teams, scenarios, and game variants.
- Expand scoring support for cooperative games and other game-specific scoring formats.

## BoardGameGeek data

BGG provides the shared game reference information. The API includes categories and mechanics for board games; BGG does not provide a separate board-game theme field. The app stores details as they are requested, so most catalog records start with only the game name and BGG ID and fill in over time.

The BGG rank dump includes game IDs, names, and ranks. A manual catalog refresh can add those names and IDs to the shared catalog, while a weekly update refreshes ranks. Pictures and other game details are fetched as games are searched or imported.

## Setup

See [setup.md](docs/setup.md) for instructions to configure Supabase, deploy the website and Edge Functions, and enable the GitHub Actions workflows.
