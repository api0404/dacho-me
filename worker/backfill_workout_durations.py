"""Preview or apply duration-only updates; never create or delete workout rows."""
import argparse
from datetime import datetime, timezone
import json
import os
from pathlib import Path

from syncworkouts.boostcamp import Boostcamp
from syncworkouts.durations import backfill_changes
from syncworkouts.notion import DATA_SOURCE, Notion
from syncworkouts.state import locked, read_secret, write_private


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--apply", action="store_true")
    parser.add_argument("--state-directory", type=Path, default=Path.home() / ".local/state/boostcamp-notion")
    parser.add_argument("--data-source", default=DATA_SOURCE)
    args = parser.parse_args()
    directory = args.state_directory
    os.umask(0o077)
    with locked(directory):
        history = Boostcamp().history(read_secret(directory / "boostcamp.token"), timezone.utc,
            lambda token: write_private(directory / "boostcamp.token", token) if args.apply else None)
        durations = {str(row["id"]): row["duration_seconds"] for rows in history.values() for row in rows
                     if "duration_seconds" in row}
        notion = Notion(read_secret(directory / "notion.token"), args.data_source)
        notion.schema(initialize=args.apply)
        matched, changes = backfill_changes(notion.pages(), durations)
        summary = {"apply": args.apply, "source_workouts": len(durations), "matched_workouts": matched,
                   "rows_to_update": len(changes)}
        if args.apply and changes:
            backup = directory / ("duration-backfill-" + datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%S%fZ") + ".json")
            write_private(backup, json.dumps([
                {"page": page.id, "properties": {key: page.properties.get(key) for key in delta}}
                for page, delta in changes], ensure_ascii=False))
            summary["backup"] = str(backup)
            for page, delta in changes:
                notion.send("PATCH", "/pages/" + page.id, {"properties": delta})
        print(json.dumps(summary))


if __name__ == "__main__":
    main()
