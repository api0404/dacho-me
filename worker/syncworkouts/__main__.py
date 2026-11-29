import argparse
from collections import Counter, defaultdict
from datetime import date, datetime, timedelta, timezone
from getpass import getpass
import json
import os
from pathlib import Path
import sqlite3
import sys
from zoneinfo import ZoneInfo

from .boostcamp import Boostcamp, validate_history
from .normalize import prepare
from .notion import Notion, property_value
from .plan import EXERCISES
from .state import State, locked, read_json, read_secret, write_private
from .sync import reconcile
from .transport import SyncError

DEFAULT_DIR = Path.home() / ".local" / "state" / "boostcamp-notion"
EXPECTED = {"warmup", "skipped_or_incomplete_set", "workout_incomplete", "preview"}


def emit(event, **fields):
    print(json.dumps({"ts": now(), "event": event, **fields}, ensure_ascii=True), flush=True)


def now() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def settings_for(directory: Path) -> dict:
    settings_file = Path(os.environ.get("SYNC_SETTINGS", directory / "settings.json"))
    settings = read_json(settings_file)
    mapping = settings.get("exercise_ids", {})
    assisted = settings.get("assisted_ids", [])
    if not isinstance(mapping, dict) or any(
        not isinstance(value, str) or not value.strip() or "," in value or len(value) > 100
        for value in mapping.values()
    ):
        raise SyncError("settings.json exercise_ids must map source IDs to valid Notion select labels")
    if not isinstance(assisted, list) or not all(isinstance(item, str) for item in assisted):
        raise SyncError("settings.json assisted_ids must be an array of exercise IDs")
    for field in ("weight_unit", "archived_weight_unit"):
        if settings.get(field) not in (None, "kg", "lb"):
            raise SyncError(f"settings.json {field} must be kg or lb")
    return settings


def run(args, directory: Path, state: State, *, notion_client=None, refresh_token=None,
        save_refresh=None, cutoff_date=None):
    counts = Counter()
    review = []

    def report(event, **fields):
        if event != "preview":
            counts[event] += 1
        if event not in EXPECTED and len(review) < 30:
            item = {"code": event}
            for field in ("workout", "date", "exercise", "page"):
                value = fields.get(field)
                if isinstance(value, str) and value:
                    item[field] = value[:160]
            if isinstance(fields.get("number"), int):
                item["number"] = fields["number"]
            review.append(item)
        if event not in EXPECTED or args.dry_run:
            emit(event, **fields)

    settings = settings_for(directory)
    timezone_name = os.environ.get("SYNC_TIMEZONE", "Europe/Vienna")
    zone = timezone.utc if timezone_name == "UTC" else ZoneInfo(timezone_name)
    cutoff = cutoff_date or date.fromisoformat(os.environ.get("SYNC_CUTOFF", "2026-11-20"))
    if args.fixture:
        notion = Notion("")
        notion.options["Übung"] = dict.fromkeys(EXERCISES)
        pages = {}
    else:
        notion = notion_client
        if notion is None:
            token = os.environ.get("NOTION_TOKEN") or read_secret(directory / "notion.token")
            if not token:
                raise SyncError("Run setup-notion first.")
            notion = Notion(token)
        ready = notion.schema()
        if not ready and not args.dry_run:
            raise SyncError("Run init-notion after validating the live dry run.")
        pages = notion.pages() if ready else {}
    learned = defaultdict(set)
    for page in pages.values():
        if page.meta.get("exercise_id"):
            learned[page.meta["exercise_id"]].add(page.meta["exercise"])

    if args.fixture:
        history = validate_history(read_json(args.fixture))
    else:
        env_refresh = os.environ.get("BOOSTCAMP_REFRESH_TOKEN")
        refresh_path = directory / "boostcamp.token"
        refresh = refresh_token or env_refresh or read_secret(refresh_path)
        if not refresh:
            raise SyncError("Run setup-boostcamp first.")
        # Legacy history uses timezone-free timestamps in the requested offset.
        # Fetch at offset zero so decoding is independent of Vienna's current DST.
        history = Boostcamp().history(refresh, timezone.utc,
            save_refresh or (lambda token: None if env_refresh else write_private(refresh_path, token)))

    workouts = prepare(history, cutoff, zone, settings, learned, report, notion.options["Übung"])

    def in_scope(page):
        completed = property_value(page.properties["Datum"], "date")
        if isinstance(completed, datetime):
            return completed.astimezone(zone).date() >= cutoff
        return completed is None or date.fromisoformat(completed) >= cutoff

    actions = reconcile(workouts, pages, notion, state, dry=args.dry_run, report=report,
                        in_scope=in_scope)
    return {"workouts": len(workouts), **actions, "skips": dict(counts),
            "attention": bool(review), "review": review,
            "review_count": sum(count for code, count in counts.items() if code not in EXPECTED)}


def status(directory: Path) -> int:
    record = read_json(directory / "health.json")
    latest = record.get("last_success")
    stale = not latest or datetime.now(timezone.utc) - datetime.fromisoformat(latest) > timedelta(hours=2, minutes=15)
    result = {**record, "stale": stale}
    print(json.dumps(result, indent=2))
    return int(stale or record.get("consecutive_failures", 0) > 0 or record.get("attention", False))


def main() -> int:
    os.umask(0o077)
    parser = argparse.ArgumentParser()
    commands = parser.add_subparsers(dest="command", required=True)
    sync = commands.add_parser("sync")
    sync.add_argument("--dry-run", action="store_true")
    sync.add_argument("--fixture", type=Path, help="Mock history input. Requires --dry-run.")
    for name in ("setup-notion", "setup-boostcamp", "init-notion", "status"):
        commands.add_parser(name)
    resolve = commands.add_parser("clear-unconfirmed")
    resolve.add_argument("key")
    resolve.add_argument("--verified-absent", action="store_true", required=True)
    args = parser.parse_args()
    if args.command == "sync" and args.fixture and not args.dry_run:
        parser.error("--fixture requires --dry-run")
    directory = Path(os.environ.get("SYNC_STATE_DIR", DEFAULT_DIR)).expanduser()
    try:
        if args.command == "status":
            return status(directory)
        if args.command == "sync" and args.fixture:
            with sqlite3.connect(":memory:") as db:
                return execute(args, directory, State(db))
        with locked(directory):
            if args.command == "setup-notion":
                require_terminal()
                token = getpass("Notion integration token: ").strip()
                if not token:
                    raise SyncError("No Notion token entered")
                Notion(token).schema()
                write_private(directory / "notion.token", token)
                emit("notion_credentials_saved")
            elif args.command == "setup-boostcamp":
                require_terminal()
                email = input("Boostcamp email: ").strip()
                password = getpass("Boostcamp password: ")
                if not email or not password:
                    raise SyncError("No Boostcamp credentials entered")
                token = Boostcamp().login(email, password)
                write_private(directory / "boostcamp.token", token)
                emit("boostcamp_credentials_saved")
            elif args.command == "init-notion":
                token = os.environ.get("NOTION_TOKEN") or read_secret(directory / "notion.token")
                if not token:
                    raise SyncError("Run setup-notion first.")
                if not Notion(token).schema(initialize=True):
                    raise SyncError("Notion schema update did not complete")
                emit("notion_schema_ready")
            else:
                with sqlite3.connect(directory / "state.sqlite") as db:
                    state = State(db)
                    if args.command == "clear-unconfirmed":
                        token = os.environ.get("NOTION_TOKEN") or read_secret(directory / "notion.token")
                        if not token:
                            raise SyncError("Run setup-notion first.")
                        notion = Notion(token)
                        if not notion.schema():
                            raise SyncError("Notion sync schema is missing")
                        if args.key in notion.pages():
                            raise SyncError("The page exists. Run sync to reconcile the pending create.")
                        if args.key not in state.pending():
                            raise SyncError("No pending create for this key")
                        state.clear(args.key)
                        emit("pending_create_cleared", key=args.key)
                    else:
                        return execute(args, directory, state)
    except (SyncError, OSError, ValueError, KeyError, TypeError, sqlite3.Error, EOFError) as error:
        emit("error", message=safe_message(error))
        return 1
    return 0


def require_terminal():
    if not sys.stdin.isatty():
        raise SyncError("Credential setup requires an interactive terminal.")


def safe_message(error: Exception) -> str:
    return str(error) if isinstance(error, SyncError) else f"{type(error).__name__}: check configuration or upstream response shape"


def execute(args, directory: Path, state: State) -> int:
    path = directory / "health.json"
    health = {} if args.dry_run else read_json(path)
    stamp = now()
    try:
        result = run(args, directory, state)
    except (SyncError, OSError, ValueError, KeyError, TypeError, sqlite3.Error) as error:
        if not args.dry_run:
            health.update(last_attempt=stamp, last_error=safe_message(error),
                          consecutive_failures=health.get("consecutive_failures", 0) + 1)
            write_private(path, json.dumps(health))
        raise
    if not args.dry_run:
        health.update(result, last_attempt=stamp, last_success=now(), last_error=None, consecutive_failures=0)
        write_private(path, json.dumps(health))
    emit("dry_run_complete" if args.dry_run else "sync_complete", **result)
    return 0


if __name__ == "__main__":
    sys.exit(main())
