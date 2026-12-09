# Game Shelf setup

This guide sets up a new Game Shelf deployment using Supabase, GitHub Pages, and GitHub Actions.

## 1. Create the Supabase database

1. Create a Supabase project.
2. Open the project's **SQL Editor**.
3. Run the complete script in [`supabase/schema.sql`](supabase/schema.sql). It creates the Game Shelf tables, functions, row-level security policies, Auth profile hooks, and private profile-picture storage bucket. Supabase supplies the built-in `auth` and `storage` schemas used by the script.

The schema is the single database setup file. There are no separate migration files to apply.

## 2. Configure Supabase Auth

In **Authentication → URL Configuration**:

- Set the Site URL to `https://<github-username>.github.io/<repository-name>/`.
- Add that URL to the allowed redirect URLs.

If accounts should be active as soon as a user signs up, turn off email confirmation in the Supabase Auth settings. Users can still update their email later; Supabase may require confirmation for an email change depending on the project's settings.

## 3. Deploy the Edge Functions

Install and authenticate the [Supabase CLI](https://supabase.com/docs/guides/cli), then link it to the project:

```sh
supabase login
supabase link --project-ref your-supabase-project-ref
```

Set the BGG application token as a Supabase Function secret and deploy the active functions:

```sh
supabase secrets set BGG_KEY="paste-your-approved-bgg-application-token-here"
supabase functions deploy bgg-enrich
supabase functions deploy bgg-import-collection
supabase functions deploy username-sign-in
```

The `bgg-hotness-digest` Edge Function is a legacy Resend-based sender. The active Hotness email is sent by GitHub Actions through Gmail SMTP, so the legacy function is not needed for that workflow.

## 4. Configure the website

Edit `site/config.public.json` with the project URL and public anon key (or publishable key, if using Supabase's newer key format):

```json
{
  "SUPABASE_URL": "https://<supabase-project-ref>.supabase.co",
  "SUPABASE_ANON_KEY": "<public-anon-or-publishable-key>"
}
```

This configuration is public and is downloaded by every visitor. Never put a service-role key, BGG application token, or email password in this file.

## 5. Publish with GitHub Pages

In the repository's **Settings → Pages**, choose deployment from a branch and publish from the repository root. Push the changes to the selected branch. The root `index.html` redirects to `site/index.html`, where the app pages, assets, and public Supabase configuration are stored.

The live URL will be:

```text
https://<github-username>.github.io/<repository-name>/
```

## 6. Configure GitHub Actions secrets

In **Settings → Secrets and variables → Actions**, add:

| Secret | Used for |
| --- | --- |
| `BGG_KEY` | Approved BGG application token for catalog/rank jobs and the daily Hotness request |
| `SUPABASE_URL` | Supabase project URL for the automation jobs |
| `SUPABASE_SERVICE_ROLE_KEY` | Server-side database access for the automation jobs; keep private |
| `GMAIL_USERNAME` | Gmail address used to send the daily Hotness email |
| `GMAIL_APP_PASSWORD` | App Password for that Gmail account |

The two BGG workflows need the first three secrets. The daily Hotness workflow also needs the Gmail secrets. The Gmail account must have 2-Step Verification enabled before creating an App Password.

## 7. Load the BGG catalog

The weekly **Sync BGG rankings** workflow runs every Monday and can also be started manually. It updates BGG ranks for games already in the catalog.

To add BGG game IDs and names across the full catalog, open **Actions → Refresh BGG game catalog → Run workflow**. This workflow runs only when started manually. It downloads BGG's rank CSV, adds missing game IDs and names, and updates ranks while preserving other metadata already stored for existing games. Images and other details are populated later when users search for games or import collections.

## 8. Verify the website

Open the Pages URL and create an account. Confirm that sign-in, game search, collection updates, and play recording work. To test the catalog refresh, check the **Refresh BGG game catalog** workflow's Actions run for a successful completion. To test Hotness email, subscribe from the collection page and manually run **Send daily BGG Hotness email**.
