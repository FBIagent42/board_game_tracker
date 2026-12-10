# Final Project Report: Game Shelf

## Project summary

Game Shelf is a web app for managing a board game collection, recording plays, and reviewing game and player statistics. It combines a shared, on-demand BGG game catalog with each user's collection, player roster, scorecards, and play history.

## Diagrams

### Current database schema

![Current Game Shelf Supabase schema](pics/supabase-schema.png)

### System design and data flow

```mermaid
flowchart LR
    Player([Player])
    Pages[GitHub Pages website]

    subgraph Supabase
        Auth[Supabase Auth]
        DB[(Game catalog, collections, plays, scorecards)]
        Storage[Profile pictures]
        Edge[Edge Functions]
    end

    BGG[BGG API and rank dump]
    Actions[GitHub Actions]
    Gmail[Gmail SMTP]

    Player --> Pages
    Pages <--> Auth
    Pages <--> DB
    Pages <--> Storage
    Pages --> Edge
    Edge <--> DB
    Edge <--> BGG
    Actions <--> BGG
    Actions <--> DB
    Actions --> Gmail
```

## Demo video or GIF

No demo video or GIF is currently included in the repository. A useful walkthrough would show signing in, searching for and adding a game, recording a play with a scorecard, and viewing the Stats page. Add a recording here when available:

<!-- Replace this note with an embedded GIF or link to the demo video. -->

## What did you learn?

- **Designing a relational model for shared and private data:** The game catalog is shared, while collections, players, scorecards, and plays belong to individual accounts. Composite keys, foreign keys, and row-level security help maintain those relationships and protect user data.
- **Working with an external API that can be delayed or rate-limited:** BGG requires 5 seconds in-between requests, so the app handles queued and transient responses, spaces game-detail requests, and stores details in Supabase for later searches.
- **BGG API** I learned about the inner working of the BGG api, which required requesting and waiting for access. I learned about the different endpoints that they offer.
- **Building features around incomplete data:** The catalog can start with a BGG ID and name, then fill in images, player counts, classifications, and other available details when people search the game. This way the database grows without having to spend a lot of time loading data. I also learned how to think around rate limitations and data size limits.
- **GitHub Actions** I extended my skills of GitHub actions to automate scripts such as daily emails and rank updating.
- **The limitations of AI Agents** I learned more of the limitations that AI has and the guidance it needs from a human mind.

## Does the project integrate with AI?

The running application does not use AI. Its game enrichment comes from BGG's API, and its search filters, random game selection, score totals, and statistics use regular database queries and application logic.

## How did you use AI to build the project?

I used Codex to help me in the development process where my current programming knowledge lacked. It helped with web implementation with HTML and JS files as well as specific Supabase migration code. I reviewed and adjusted the generated code against the app's actual schema and behavior. 

## Why this project is interesting to me

This was a super interesting project for me because I love board games. I currently have a board game app that I use to track my collection and times playing, but there are features I wish it had and ones I wish were implemented differently. This project gave me the opportunity to build I product that I would use in my daily life with the opportunity to scale to other users.

## Reliability, scaling, and security

### Failover strategy

The app retries BGG requests that are queued or return common transient error statuses. When a collection import succeeds but game enrichment fails, the collection is still imported and the response includes an enrichment warning. Catalog details already stored in Supabase remain available while BGG is unavailable.

Application-level failover is limited to retries and manual reruns of GitHub Actions. The project does not currently configure a second database provider or cross-region failover, and this report does not assume a separate backup or disaster-recovery plan.

### Scaling and performance

The static website is served by GitHub Pages, while Supabase provides the managed database, authentication, and storage. Game details are fetched on demand instead of scraping every game's full metadata up front. The enrichment function requests at most 20 games from BGG per API call, checks completeness before fetching, and applies a 30-day cooldown to previously checked games. Imports and rank updates are sent in batches. There would be scaling issues if I did not upgrade to a better Supabase plan as they limit the number of requests to the database. If I had a substantial number of users I could exceed this limit or the database size limit. As users increased I would want to grab the entire database from BGG and do a rotating refresh to make sure I have correct data. If I were to turn this website into an app I would want to store most of the user specific data on the users device rather than my database.

The database has indexes for common lookups such as game names, ranks, plays by game and date, and game classifications. The project has not been load-tested. Random catalog selection currently uses a database query ordered by `random()`, which may need optimization as the catalog or traffic grows.

### Authentication

Supabase Auth handles password verification, password storage, and session tokens; the app does not store plaintext passwords. Users enter a username, which a server-side Edge Function resolves to the account email before asking Supabase Auth to verify the password. Row-level security uses the signed-in Auth identity to limit collection, player, play, and scorecard access to the correct application user. The browser uses only the public Supabase key.

