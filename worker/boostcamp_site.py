"""Private subprocess for the dacho.me Boostcamp integration."""
from argparse import Namespace
from datetime import date, timezone
import json
import os
from pathlib import Path
import sqlite3
import sys

from syncworkouts.__main__ import run
from syncworkouts.boostcamp import Boostcamp
from syncworkouts.notion import Notion
from syncworkouts.state import State, locked, write_private
from syncworkouts.transport import APIError, SyncError


def execute(request, rotation):
    operation = request["operation"]
    if operation == "connect":
        return {"refreshToken": Boostcamp().login(request["email"], request["password"])}
    notion = Notion(request["notionToken"], request["dataSource"])
    if operation == "validate":
        notion.schema()
        return {}
    if operation != "sync":
        raise ValueError("Unknown operation")
    directory = Path(request["stateDirectory"])
    with locked(directory):
        if not (directory / "settings.json").exists():
            write_private(directory / "settings.json", '{"archived_weight_unit":"lb"}')
        notion.schema(initialize=True)
        with sqlite3.connect(directory / "state.sqlite") as database:
            metrics = run(Namespace(fixture=None, dry_run=False), directory, State(database),
                          notion_client=notion, refresh_token=request["refreshToken"],
                          save_refresh=lambda token: rotation.update(refreshToken=token),
                          cutoff_date=date.fromisoformat(request["cutoff"]))
    return {"metrics": metrics}


def main():
    os.umask(0o077)
    request = json.load(sys.stdin)
    rotation = {}
    # The core CLI also emits structured diagnostics. The website keeps only
    # the result summary, and the worker transport never exposes stdout logs.
    import contextlib
    try:
        with open(os.devnull, "w") as devnull, contextlib.redirect_stdout(devnull):
            response = execute(request, rotation)
        response = {"ok": True, **response}
    except APIError as error:
        response = {"ok": False, "code": f"http_{error.status or 0}"}
    except SyncError as error:
        message = str(error)
        code = (
            "reauth" if "refresh rejected" in message or "rejected a fresh" in message
            else "notion_schema" if "Notion property" in message
            else "needs_review" if "outcome unknown" in message or "confirmed Notion rows" in message
            else "duration_history" if "duration history" in message
            else "upstream"
        )
        response = {"ok": False, "code": code}
    except (KeyError, TypeError, ValueError, OSError, sqlite3.Error):
        response = {"ok": False, "code": "worker"}
    print(json.dumps({**response, **rotation}))


if __name__ == "__main__":
    main()
