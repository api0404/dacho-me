"""Export stored provider occupancy readings as JSON to stdout."""

import argparse
import json
from pathlib import Path
import sqlite3
import sys


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("database", type=Path, help="Path to media.sqlite")
    args = parser.parse_args()

    database_uri = args.database.resolve().as_uri() + "?mode=ro"
    with sqlite3.connect(database_uri, uri=True) as db:
        db.row_factory = sqlite3.Row
        db.execute("BEGIN")
        studios = [
            dict(row)
            for row in db.execute(
                """SELECT id, name, time_zone FROM occupancy_studios
                   WHERE id IN (SELECT DISTINCT studio_id FROM occupancy_observations)
                   ORDER BY id"""
            )
        ]
        observations = [
            dict(row)
            for row in db.execute(
                """SELECT studio_id, poll_slot, sampled_at, hour_start, hour_end, percentage
                   FROM occupancy_observations ORDER BY studio_id, poll_slot"""
            )
        ]

    json.dump(
        {"version": 1, "time_unit": "unix_ms", "studios": studios, "observations": observations},
        sys.stdout,
        separators=(",", ":"),
        allow_nan=False,
    )
    print()


if __name__ == "__main__":
    main()
