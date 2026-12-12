"""Fetch and normalize Boostcamp history for the PostgreSQL application."""
from collections import Counter, defaultdict
from dataclasses import asdict
from datetime import date, timezone
import json
import sys
from zoneinfo import ZoneInfo

from syncworkouts.boostcamp import Boostcamp
from syncworkouts.normalize import prepare
from syncworkouts.transport import APIError, SyncError

EXPECTED = {"warmup", "skipped_or_incomplete_set", "workout_incomplete", "preview"}


def execute(request, rotation):
    provider = Boostcamp()
    if request["operation"] == "connect":
        return {"refreshToken": provider.login(request["email"], request["password"])}
    if request["operation"] != "sync":
        raise ValueError("Unknown operation")
    history = provider.history(request["refreshToken"], timezone.utc,
                               lambda token: rotation.update(refreshToken=token),
                               probe_program=request.get("probeProgram") is True, sync_program=True)
    learned = defaultdict(set)
    for item in request.get("exercises", []):
        if item["providerId"]:
            learned[item["providerId"]].add(item["name"])
    counts = Counter()
    review = []

    def report(event, **fields):
        if event in EXPECTED:
            return
        counts[event] += 1
        if len(review) < 30:
            item = {"code": event}
            for field in ("workout", "date", "exercise"):
                if isinstance(fields.get(field), str):
                    item[field] = fields[field][:160]
            if isinstance(fields.get("number"), int):
                item["number"] = fields["number"]
            review.append(item)

    zone = ZoneInfo("Europe/Vienna")
    workouts = prepare(history, date.fromisoformat(request["cutoff"]), zone,
                       {"archived_weight_unit": "lb"}, learned, report,
                       [item["name"] for item in request.get("exercises", [])])
    return {"workouts": [{**asdict(workout), "completed": workout.completed.isoformat()} for workout in workouts],
            "review": review, "reviewCount": sum(counts.values()),
            **({"programAudit": provider.program_audit} if provider.program_audit else {}),
            "programResult": provider.program_result or {"state": "unavailable", "reason": "probe_not_completed"}}


def main():
    rotation = {}
    try:
        response = {"ok": True, **execute(json.load(sys.stdin), rotation)}
    except APIError as error:
        response = {"ok": False, "code": f"http_{error.status or 0}"}
    except SyncError as error:
        response = {"ok": False, "code": "reauth" if "refresh rejected" in str(error) else "upstream"}
    except (KeyError, TypeError, ValueError, OSError):
        response = {"ok": False, "code": "worker"}
    print(json.dumps({**response, **rotation}, allow_nan=False))


if __name__ == "__main__":
    main()
