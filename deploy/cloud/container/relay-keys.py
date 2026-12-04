"""Moves the Telegram bots' relay to this cloud server (DL-286).

telegram-setup.sh runs it as root on the server, with the Python that comes with Ubuntu (the
standard library only). The Cloudflare API token is read from standard input and is never
printed, saved or put in a command line.

  python3 -I relay-keys.py find < token
      Finds the relay "chetana-relay" that "Set up Telegram test.command" put online from the
      Mac, and prints its workers.dev address (not a secret).

  python3 -I relay-keys.py put --account ID --public-key FILE --pull-key FILE \
      --link-key FILE < token
      Gives the relay this server's office public key, pull key and Lease check key, as the
      Mac's `wrangler secret put` does. From then on the relay seals new messages for this server
      and accepts only this server's pull key, so the Mac test app's bots stop by themselves.
      "Set up Telegram test.command" on the Mac gives the relay the Mac's keys again.

      With --alert-token FILE --alert-chats FILE (the alert bot of jobs-setup.sh) it also gives
      the relay the alert bot, its chat with the Owner and this server's office key (DL-294):
      the relay tells the Owner when this server has collected nothing for 10 minutes. After a
      move back to the Mac (another office key) the relay sends no such alert.

The bot tokens and webhook words already in the relay stay as they are, and so do the bots'
webhooks.
"""

from __future__ import annotations

import argparse
import hashlib
import json
import re
import sys
import time
import urllib.error
import urllib.request
from collections.abc import Callable
from pathlib import Path
from typing import Any

API = "https://api.cloudflare.com/client/v4"
RELAY_SCRIPT = "chetana-relay"
SUBDOMAIN_SHAPE = re.compile(r"[a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?")
TOKEN_SHAPE = re.compile(r"[A-Za-z0-9_-]{20,200}")
SECRET_NAMES = ("OFFICE_PUBLIC_KEY", "OFFICE_PULL_KEY", "LINK_CHECK_KEY")
ALERT_SECRET = "ALERT_BOT"
ALERT_TOKEN_SHAPE = re.compile(r"[0-9]{5,16}:[A-Za-z0-9_-]{30,64}")
CHAT_SHAPE = re.compile(r"-?[0-9]{1,20}")
TOKEN_HELP = (
    "Cloudflare did not accept the token. Make it again: My Profile, API Tokens, Create Token, "
    "Create Custom Token, permission Account, Workers Scripts, Edit."
)

# One HTTP call: (method, url, headers, body) -> (status, answer body). Replaced in tests.
Send = Callable[[str, str, dict[str, str], bytes | None], tuple[int, bytes]]


class RelayKeysError(Exception):
    """A plain message for the Owner; it never holds the token or a key."""


def _send(method: str, url: str, headers: dict[str, str], body: bytes | None) -> tuple[int, bytes]:
    request = urllib.request.Request(url, data=body, headers=headers, method=method)
    try:
        with urllib.request.urlopen(request, timeout=30) as answer:
            return answer.status, answer.read()
    except urllib.error.HTTPError as error:
        return error.code, error.read()
    except (OSError, ValueError) as error:
        raise RelayKeysError(
            "Cloudflare could not be reached. Check the internet and try again."
        ) from error


def call(token: str, method: str, path: str, send: Send, body: dict[str, Any] | None = None) -> Any:
    headers = {"Authorization": f"Bearer {token}", "Accept": "application/json"}
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    status, raw = send(method, API + path, headers, data)
    if status in (401, 403):
        raise RelayKeysError(TOKEN_HELP)
    try:
        answer = json.loads(raw.decode("utf-8"))
    except (UnicodeDecodeError, ValueError):
        answer = {}
    if status >= 400 or not isinstance(answer, dict) or answer.get("success") is not True:
        raise RelayKeysError(f"Cloudflare refused the request (HTTP {status}). Try again later.")
    return answer.get("result")


def find_relay(token: str, send: Send = _send) -> tuple[str, str]:
    """The account that holds the relay, and the relay's workers.dev address."""
    accounts = call(token, "GET", "/accounts?per_page=50", send)
    holders: list[str] = []
    for account in accounts if isinstance(accounts, list) else []:
        account_id = str(account.get("id", "")) if isinstance(account, dict) else ""
        if not re.fullmatch(r"[0-9a-f]{32}", account_id):
            continue
        scripts = call(token, "GET", f"/accounts/{account_id}/workers/scripts", send)
        listed = scripts if isinstance(scripts, list) else []
        names = {script.get("id") for script in listed if isinstance(script, dict)}
        if RELAY_SCRIPT in names:
            holders.append(account_id)
    if not holders:
        raise RelayKeysError(
            "The relay chetana-relay was not found with this token. Run Set up Telegram "
            "test.command on the Mac first, and give the token your Cloudflare account."
        )
    if len(holders) > 1:
        raise RelayKeysError(
            "More than one Cloudflare account has a chetana-relay. Limit the token to one account."
        )
    account_id = holders[0]
    subdomain = call(token, "GET", f"/accounts/{account_id}/workers/subdomain", send)
    name = subdomain.get("subdomain") if isinstance(subdomain, dict) else None
    if not isinstance(name, str) or not SUBDOMAIN_SHAPE.fullmatch(name):
        raise RelayKeysError("The relay's workers.dev address was not found.")
    return account_id, f"{RELAY_SCRIPT}.{name}.workers.dev"


def alert_secret(
    public_key: Path, token_file: Path, chats_file: Path, now: float | None = None
) -> str:
    """DL-294: the alert bot, the Owner's chat with it, the SHA-256 of this server's office
    public key as the relay keeps it (relay/src/away.ts works out the same), and when it was
    given: the relay alerts only after this server has collected once since then."""
    bot_token = token_file.read_text(encoding="utf-8").strip()
    try:
        chats = json.loads(chats_file.read_text(encoding="utf-8"))
    except json.JSONDecodeError:
        chats = None
    owner = str(chats.get("owner", "")) if isinstance(chats, dict) else ""
    if not ALERT_TOKEN_SHAPE.fullmatch(bot_token) or not CHAT_SHAPE.fullmatch(owner):
        raise RelayKeysError("The alert bot is not set up right. Run jobs-setup.sh again.")
    office = hashlib.sha256(
        public_key.read_text(encoding="utf-8").strip().encode("utf-8")
    ).hexdigest()
    since = int(time.time() if now is None else now)
    return json.dumps({"token": bot_token, "chat_id": owner, "office": office, "since": since})


def put_keys(
    token: str,
    account_id: str,
    files: dict[str, Path],
    send: Send = _send,
    alert: str | None = None,
) -> None:
    """Gives the relay this server's three keys, one call each, and the alert bot when given;
    running it again puts the same values again."""
    if not re.fullmatch(r"[0-9a-f]{32}", account_id):
        raise RelayKeysError("The Cloudflare account is not right.")
    values: list[tuple[str, str]] = []
    for name in SECRET_NAMES:
        # As `wrangler secret put` does, without the line end at the close.
        value = files[name].read_text(encoding="utf-8").rstrip()
        if not value:
            raise RelayKeysError(f"The server's {name} file is empty. Run telegram-setup.sh again.")
        values.append((name, value))
    if alert is not None:
        values.append((ALERT_SECRET, alert))
    for name, value in values:
        call(
            token,
            "PUT",
            f"/accounts/{account_id}/workers/scripts/{RELAY_SCRIPT}/secrets",
            send,
            {"name": name, "text": value, "type": "secret_text"},
        )


def read_token() -> str:
    token = sys.stdin.readline().strip()
    if not TOKEN_SHAPE.fullmatch(token):
        raise RelayKeysError("That does not look like a Cloudflare API token.")
    return token


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description="Move the Telegram relay to this server")
    commands = parser.add_subparsers(dest="command", required=True)
    commands.add_parser("find")
    put = commands.add_parser("put")
    put.add_argument("--account", required=True)
    put.add_argument("--public-key", required=True, type=Path)
    put.add_argument("--pull-key", required=True, type=Path)
    put.add_argument("--link-key", required=True, type=Path)
    put.add_argument("--alert-token", type=Path)
    put.add_argument("--alert-chats", type=Path)
    arguments = parser.parse_args(argv)
    try:
        token = read_token()
        if arguments.command == "find":
            account_id, host = find_relay(token)
            print(f"{account_id} {host}")
        else:
            alert = (
                alert_secret(arguments.public_key, arguments.alert_token, arguments.alert_chats)
                if arguments.alert_token and arguments.alert_chats
                else None
            )
            put_keys(
                token,
                arguments.account,
                {
                    "OFFICE_PUBLIC_KEY": arguments.public_key,
                    "OFFICE_PULL_KEY": arguments.pull_key,
                    "LINK_CHECK_KEY": arguments.link_key,
                },
                alert=alert,
            )
    except RelayKeysError as error:
        print(str(error), file=sys.stderr)
        return 1
    return 0


if __name__ == "__main__":
    sys.exit(main())
