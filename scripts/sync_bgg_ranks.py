"""Download BGG's authenticated rank dump and sync overall ranks to Supabase."""

from __future__ import annotations

import csv
import io
import json
import os
import re
import sys
import zipfile
from datetime import date
from html.parser import HTMLParser
from urllib.parse import urljoin

import requests


BGG_LOGIN_URL = "https://boardgamegeek.com/login/api/v1"
BGG_DUMP_PAGE = "https://boardgamegeek.com/data_dumps/bg_ranks"
SUPABASE_TIMEOUT_SECONDS = 90
SYNC_BATCH_SIZE = 1_000


class DownloadLinks(HTMLParser):
    def __init__(self) -> None:
        super().__init__()
        self.links: list[tuple[str, str]] = []
        self._href: str | None = None
        self._text: list[str] = []

    def handle_starttag(self, tag: str, attrs: list[tuple[str, str | None]]) -> None:
        if tag == "a":
            self._href = dict(attrs).get("href")
            self._text = []

    def handle_data(self, data: str) -> None:
        if self._href is not None:
            self._text.append(data)

    def handle_endtag(self, tag: str) -> None:
        if tag == "a" and self._href is not None:
            self.links.append((self._href, " ".join(self._text).strip()))
            self._href = None
            self._text = []


def required_env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise RuntimeError(f"Required GitHub Actions secret {name} is not configured.")
    return value


def get_latest_dump_url(session: requests.Session) -> str:
    response = session.get(BGG_DUMP_PAGE, timeout=45)
    if response.status_code != 200:
        raise RuntimeError(f"BGG rank dump page returned HTTP {response.status_code}.")

    parser = DownloadLinks()
    parser.feed(response.text)
    candidates: list[tuple[date, str]] = []
    fallback: list[str] = []
    for href, label in parser.links:
        absolute_url = urljoin(BGG_DUMP_PAGE, href)
        searchable = f"{href} {label}".lower()
        if not any(token in searchable for token in ("boardgames_ranks", "boardgames_export", ".zip", "download")):
            continue
        fallback.append(absolute_url)
        match = re.search(r"(20\d{2}-\d{2}-\d{2})", searchable)
        if match:
            try:
                candidates.append((date.fromisoformat(match.group(1)), absolute_url))
            except ValueError:
                pass

    if candidates:
        return max(candidates, key=lambda item: item[0])[1]
    if fallback:
        return fallback[0]
    raise RuntimeError("No downloadable BGG rank dump link was found. Check the BGG login secrets or dump page format.")


def login_to_bgg(session: requests.Session, username: str, password: str) -> None:
    response = session.post(
        BGG_LOGIN_URL,
        json={"credentials": {"username": username, "password": password}},
        headers={
            "Accept": "application/json",
            "Content-Type": "application/json",
            "Origin": "https://boardgamegeek.com",
            "Referer": "https://boardgamegeek.com/login",
            "User-Agent": "GameShelfRankSync/1.0",
        },
        timeout=45,
    )
    if not 200 <= response.status_code < 300:
        if response.status_code == 403:
            raise RuntimeError(
                "BGG denied the automated login request (HTTP 403). This may be an anti-abuse block on the runner, "
                "not an incorrect password. Confirm the BGG secrets, then try again."
            )
        if response.status_code in (400, 401):
            raise RuntimeError(
                f"BGG login rejected the credentials (HTTP {response.status_code}). Check BGG_USERNAME and BGG_PASSWORD."
            )
        raise RuntimeError(f"BGG login failed with HTTP {response.status_code}.")


def download_csv(session: requests.Session, dump_url: str) -> tuple[str, bytes]:
    response = session.get(dump_url, timeout=120)
    if response.status_code != 200:
        raise RuntimeError(f"BGG rank dump download returned HTTP {response.status_code}.")
    try:
        with zipfile.ZipFile(io.BytesIO(response.content)) as archive:
            csv_members = [name for name in archive.namelist() if name.lower().endswith(".csv")]
            if not csv_members:
                raise RuntimeError("The downloaded BGG ZIP did not contain a CSV file.")
            member = next((name for name in csv_members if "rank" in name.lower()), csv_members[0])
            return member, archive.read(member)
    except zipfile.BadZipFile as error:
        raise RuntimeError("BGG returned a response that was not a valid ZIP dump.") from error


def parse_rank_rows(csv_bytes: bytes) -> list[dict[str, int]]:
    text = csv_bytes.decode("utf-8-sig")
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames or not {"id", "rank"}.issubset({name.strip().lower() for name in reader.fieldnames}):
        raise RuntimeError("The downloaded CSV does not contain the expected id and rank columns.")
    headers = {name.strip().lower(): name for name in reader.fieldnames}
    rows: list[dict[str, int]] = []
    for row in reader:
        try:
            game_id = int(row[headers["id"]])
            rank_text = (row[headers["rank"]] or "").strip()
            rank = int(rank_text) if rank_text else None
        except (TypeError, ValueError):
            continue
        if game_id > 0 and rank is not None and rank >= 0:
            rows.append({"game_id": game_id, "bgg_rank": rank})
    if len(rows) < 10_000:
        raise RuntimeError(f"Only {len(rows)} valid rank rows were parsed; refusing to sync an incomplete dump.")
    return rows


def sync_to_supabase(rows: list[dict[str, int]], supabase_url: str, service_key: str) -> int:
    endpoint = f"{supabase_url.rstrip('/')}/rest/v1/rpc/sync_bgg_ranks"
    headers = {
        "apikey": service_key,
        "Authorization": f"Bearer {service_key}",
        "Content-Type": "application/json",
    }
    updated_total = 0
    with requests.Session() as session:
        for offset in range(0, len(rows), SYNC_BATCH_SIZE):
            response = session.post(
                endpoint,
                headers=headers,
                json={"p_rows": rows[offset : offset + SYNC_BATCH_SIZE]},
                timeout=SUPABASE_TIMEOUT_SECONDS,
            )
            if response.status_code != 200:
                raise RuntimeError(f"Supabase rank sync failed with HTTP {response.status_code}.")
            try:
                updated_total += int(response.json())
            except (TypeError, ValueError):
                # Continue if PostgREST returns an empty success body; all batches still succeeded.
                pass
    return updated_total


def main() -> int:
    username = required_env("BGG_USERNAME")
    password = required_env("BGG_PASSWORD")
    supabase_url = required_env("SUPABASE_URL")
    service_key = required_env("SUPABASE_SERVICE_ROLE_KEY")

    with requests.Session() as bgg_session:
        bgg_session.headers.update({"User-Agent": "GameShelfRankSync/1.0"})
        login_to_bgg(bgg_session, username, password)
        dump_url = get_latest_dump_url(bgg_session)
        member, csv_bytes = download_csv(bgg_session, dump_url)

    rows = parse_rank_rows(csv_bytes)
    updated_total = sync_to_supabase(rows, supabase_url, service_key)
    print(f"Synced {updated_total:,} game ranks from {member} ({len(rows):,} source rows).")
    return 0


if __name__ == "__main__":
    try:
        raise SystemExit(main())
    except requests.RequestException as error:
        print(f"BGG rank sync failed during an HTTP request ({type(error).__name__}).", file=sys.stderr)
        raise SystemExit(1)
    except RuntimeError as error:
        print(f"BGG rank sync failed: {error}", file=sys.stderr)
        raise SystemExit(1)
