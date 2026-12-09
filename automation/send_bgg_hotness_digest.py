"""Email today's BGG Hotness list to opted-in Game Shelf users."""

from __future__ import annotations

import os
import re
import smtplib
import ssl
import time
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from email.message import EmailMessage
from email.utils import formataddr
from typing import Any

import requests


BGG_HOTNESS_URL = "https://boardgamegeek.com/xmlapi2/hot?type=boardgame"
SMTP_HOST = "smtp.gmail.com"
SMTP_PORT = 587
SUBSCRIPTIONS_TABLE = "bgg_hotness_subscriptions"
MAX_GAMES = 10
PAGE_SIZE = 1000


def required_env(name: str) -> str:
    value = os.environ.get(name, "").strip()
    if not value:
        raise RuntimeError(f"Missing required GitHub Actions secret: {name}")
    return value


def fetch_hot_games() -> list[dict[str, Any]]:
    api_key = required_env("BGG_KEY")
    headers = {"Authorization": f"Bearer {api_key}", "User-Agent": "GameShelf/1.0"}

    for attempt in range(1, 6):
        response = requests.get(BGG_HOTNESS_URL, headers=headers, timeout=45)
        if response.status_code == 202 or response.status_code in {429, 500, 502, 503, 504}:
            if attempt == 5:
                raise RuntimeError(f"BGG Hotness was unavailable after {attempt} attempts (HTTP {response.status_code}).")
            retry_after = response.headers.get("Retry-After", "")
            try:
                delay = max(5, int(retry_after))
            except ValueError:
                delay = 5
            time.sleep(delay)
            continue
        if not response.ok:
            raise RuntimeError(f"BGG returned HTTP {response.status_code} for Hotness.")
        return parse_hot_games(response.content)

    raise RuntimeError("BGG Hotness could not be loaded.")


def parse_hot_games(xml_content: bytes) -> list[dict[str, Any]]:
    try:
        root = ET.fromstring(xml_content)
    except ET.ParseError as exc:
        raise RuntimeError("BGG returned invalid XML for Hotness.") from exc
    if root.tag != "items":
        raise RuntimeError("BGG returned an invalid Hotness list.")

    games = []
    for index, item in enumerate(root.findall("item")[:MAX_GAMES], start=1):
        try:
            game_id = int(item.attrib["id"])
        except (KeyError, ValueError):
            continue
        name_node = item.find("name")
        year_node = item.find("yearpublished")
        try:
            rank = int(item.attrib.get("rank", index))
        except ValueError:
            rank = index
        games.append(
            {
                "id": game_id,
                "rank": rank if rank > 0 else index,
                "name": name_node.attrib.get("value", f"Board game {game_id}") if name_node is not None else f"Board game {game_id}",
                "year": year_node.attrib.get("value", "") if year_node is not None else "",
            }
        )
    if not games:
        raise RuntimeError("BGG returned no hot board games.")
    return games


def supabase_headers() -> dict[str, str]:
    key = required_env("SUPABASE_SERVICE_ROLE_KEY")
    return {
        "apikey": key,
        "Authorization": f"Bearer {key}",
        "Accept": "application/json",
    }


def supabase_url(path: str) -> str:
    base_url = required_env("SUPABASE_URL").rstrip("/")
    return f"{base_url}{path}"


def load_subscriptions() -> list[dict[str, Any]]:
    subscriptions = []
    offset = 0
    while True:
        response = requests.get(
            supabase_url(f"/rest/v1/{SUBSCRIPTIONS_TABLE}"),
            params={
                "select": "user_id,email,last_sent_on",
                "order": "user_id.asc",
                "limit": PAGE_SIZE,
                "offset": offset,
            },
            headers=supabase_headers(),
            timeout=45,
        )
        if not response.ok:
            raise RuntimeError(f"Could not load digest subscriptions (HTTP {response.status_code}).")
        page = response.json()
        if not isinstance(page, list):
            raise RuntimeError("Supabase returned an unexpected subscription response.")
        subscriptions.extend(page)
        if len(page) < PAGE_SIZE:
            return subscriptions
        offset += PAGE_SIZE


def is_valid_email(value: Any) -> bool:
    return isinstance(value, str) and bool(re.fullmatch(r"[^\s<>@]+@[^\s<>@]+\.[^\s<>@]+", value))


def build_text_body(games: list[dict[str, Any]], date_label: str) -> str:
    game_lines = []
    for game in games:
        year = f" ({game['year']})" if game["year"] else ""
        game_lines.append(
            f"#{game['rank']}. {game['name']}{year} — "
            f"https://boardgamegeek.com/boardgame/{game['id']}"
        )
    return (
        f"Game Shelf — Daily BGG Hotness\nTop 10 hot board games · {date_label}\n\n"
        + "\n".join(game_lines)
        + "\n\nManage your email preferences: "
        + "https://fbiagent42.github.io/board_game_tracker/collection.html"
        + "\nPowered by BoardGameGeek: https://boardgamegeek.com/hotness\n"
    )


def build_html_body(games: list[dict[str, Any]], date_label: str) -> str:
    import html

    rows = []
    for game in games:
        year = f" ({html.escape(str(game['year']))})" if game["year"] else ""
        rows.append(
            '<li style="padding:8px 0">'
            f"<strong>#{game['rank']}.</strong> "
            f'<a href="https://boardgamegeek.com/boardgame/{game["id"]}" style="color:#355d49">'
            f"{html.escape(str(game['name']))}</a>{year}</li>"
        )
    return (
        '<div style="font-family:Arial,sans-serif;color:#242a27;max-width:600px;margin:auto">'
        '<p style="color:#355d49;font-size:12px;font-weight:bold;letter-spacing:2px">'
        "GAME SHELF · DAILY DIGEST</p><h1 style=\"font-size:26px\">Today's BGG Hotness</h1>"
        f'<p style="color:#717a74">Top 10 hot board games · {html.escape(date_label)}</p>'
        f'<ol style="padding-left:22px">{"".join(rows)}</ol>'
        '<p style="margin-top:28px;padding-top:16px;border-top:1px solid #e4e4dc;'
        'font-size:12px;color:#717a74">'
        '<a href="https://fbiagent42.github.io/board_game_tracker/collection.html" '
        'style="color:#355d49">Manage your email preferences</a><br/>Powered by '
        '<a href="https://boardgamegeek.com/hotness" style="color:#355d49">'
        "BoardGameGeek</a>.</p></div>"
    )


def send_email(recipient: str, sender: str, app_password: str, games: list[dict[str, Any]], date_label: str) -> None:
    message = EmailMessage()
    message["From"] = formataddr(("Game Shelf", sender))
    message["To"] = recipient
    message["Subject"] = f"Today's BGG Hotness - {date_label}"
    message.set_content(build_text_body(games, date_label))
    message.add_alternative(build_html_body(games, date_label), subtype="html")

    try:
        with smtplib.SMTP(SMTP_HOST, SMTP_PORT, timeout=30) as smtp:
            smtp.ehlo()
            smtp.starttls(context=ssl.create_default_context())
            smtp.ehlo()
            smtp.login(sender, "".join(app_password.split()))
            smtp.send_message(message)
    except smtplib.SMTPException as exc:
        raise RuntimeError("Gmail SMTP could not send a digest message. Check the sender address and App Password.") from exc


def mark_sent(user_id: int, date_label: str) -> None:
    response = requests.patch(
        supabase_url(f"/rest/v1/{SUBSCRIPTIONS_TABLE}"),
        params={"user_id": f"eq.{user_id}"},
        headers={**supabase_headers(), "Prefer": "return=minimal", "Content-Type": "application/json"},
        json={"last_sent_on": date_label},
        timeout=45,
    )
    if not response.ok:
        raise RuntimeError(f"Could not record digest delivery (HTTP {response.status_code}).")


def main() -> None:
    today = datetime.now(timezone.utc).date().isoformat()
    subscriptions = load_subscriptions()
    due = [
        item for item in subscriptions
        if item.get("last_sent_on") != today and is_valid_email(item.get("email"))
    ]
    if not due:
        print("No subscribers are due for today's digest.")
        return

    games = fetch_hot_games()
    sender = required_env("GMAIL_USERNAME")
    app_password = required_env("GMAIL_APP_PASSWORD")
    if not is_valid_email(sender):
        raise RuntimeError("GMAIL_USERNAME must be a valid sender email address.")
    delivered = 0
    for subscriber in due:
        send_email(subscriber["email"], sender, app_password, games, today)
        mark_sent(int(subscriber["user_id"]), today)
        delivered += 1

    print(f"Sent today's BGG Hotness digest to {delivered} subscriber(s).")


if __name__ == "__main__":
    main()
