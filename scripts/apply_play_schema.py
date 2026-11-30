"""Apply the player, play, scorecard, and RLS migration to Supabase."""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
MIGRATION = ROOT / "supabase" / "migrations" / "20261130000100_plays_players_scorecards.sql"


def main() -> None:
    with (ROOT / "config.secret.json").open("r", encoding="utf-8-sig") as file:
        secret = json.load(file)

    access_token = str(secret.get("SUPABASE_ACCESS_TOKEN", "")).strip()
    project_ref = str(secret.get("SUPABASE_PROJECT_REF", "")).strip()
    if not access_token or not project_ref:
        raise RuntimeError("Supabase access token or project ref is missing from config.secret.json.")

    sql = MIGRATION.read_text(encoding="utf-8")
    url = (
        "https://api.supabase.com/v1/projects/"
        f"{urllib.parse.quote(project_ref, safe='')}/database/query"
    )
    request = urllib.request.Request(
        url,
        data=json.dumps({"query": sql}).encode("utf-8"),
        headers={
            "Authorization": f"Bearer {access_token}",
            "Content-Type": "application/json",
        },
        method="POST",
    )
    try:
        with urllib.request.urlopen(request, timeout=90) as response:
            response.read()
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")[:2000]
        raise RuntimeError(f"Supabase migration failed (HTTP {error.code}): {detail}") from error

    print("Applied player, play, scorecard, row security, and play-count schema.")


if __name__ == "__main__":
    main()
