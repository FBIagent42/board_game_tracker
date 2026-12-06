"""Apply the migration that allows plays to reuse scorecard templates."""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path


ROOT = Path(__file__).resolve().parent.parent
MIGRATION = ROOT / "supabase" / "migrations" / "20261206000100_reusable_scorecard_templates.sql"


def run_query(project_ref: str, access_token: str, sql: str) -> bytes:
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
            return response.read()
    except urllib.error.HTTPError as error:
        detail = error.read().decode("utf-8", errors="replace")[:2000]
        raise RuntimeError(f"Supabase database query failed (HTTP {error.code}): {detail}") from error


def main() -> None:
    with (ROOT / "config.secret.json").open("r", encoding="utf-8-sig") as file:
        secret = json.load(file)

    access_token = str(secret.get("SUPABASE_ACCESS_TOKEN", "")).strip()
    project_ref = str(secret.get("SUPABASE_PROJECT_REF", "")).strip()
    if not access_token or not project_ref:
        raise RuntimeError("Supabase access token or project ref is missing from config.secret.json.")

    run_query(project_ref, access_token, MIGRATION.read_text(encoding="utf-8"))
    result = run_query(
        project_ref,
        access_token,
        """
        select exists (
          select 1
          from pg_constraint
          where conrelid = 'public.play'::regclass
            and conname = 'play_scorecard_id_key'
        ) as scorecard_id_is_unique;
        """,
    )
    rows = json.loads(result or b"[]")
    if rows and rows[0].get("scorecard_id_is_unique"):
        raise RuntimeError("Migration ran, but the scorecard uniqueness constraint is still present.")

    print("Applied reusable scorecard template migration; the uniqueness constraint is absent.")


if __name__ == "__main__":
    main()
