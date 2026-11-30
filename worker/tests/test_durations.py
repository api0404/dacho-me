from copy import deepcopy
from dataclasses import replace
from datetime import datetime, timezone
import json
import sqlite3
import unittest
from unittest.mock import patch

from syncworkouts.boostcamp import Boostcamp, validate_durations
from syncworkouts.durations import backfill_changes
from syncworkouts.models import Workout, WorkingSet
from syncworkouts.notion import DURATION, SOURCE, Notion, Page, plain
from syncworkouts.state import State
from syncworkouts.sync import reconcile
from syncworkouts.transport import SyncError


def response(rows, more=False):
    return {"data": {"paged": {"program_workout_log": {"updated": rows, "hasMore": more}}}}


class MemoryNotion(Notion):
    def __init__(self):
        self.rows = {}
    def create(self, props):
        key = plain(props["Boostcamp-ID"]["rich_text"])
        self.rows[key] = Page(key, key, json.loads(plain(props[SOURCE]["rich_text"])), deepcopy(props))
    def update(self, page, props):
        from syncworkouts.notion import changed_properties
        delta = changed_properties(page, props)
        if delta:
            self.create({**page.properties, **props})
        return bool(delta)


class DurationTests(unittest.TestCase):
    def test_only_positive_integer_seconds_for_completed_workouts(self):
        rows = [{"id": str(i), "status": "done", "duration": value}
                for i, value in enumerate([5633, 0, -1, True, "60", 12.5, None])]
        rows += [{"id": "unfinished", "status": "doing", "duration": 80}]
        self.assertEqual(validate_durations(response(rows)), {"0": 5633})

    def test_incomplete_or_conflicting_responses_fail_without_truncation(self):
        for value in [{}, response([], True), response([{"id": "a"}, {"id": "a"}]), response([None])]:
            with self.subTest(value=value), self.assertRaises(SyncError):
                validate_durations(value)

    def test_history_enriches_by_id_using_the_same_refreshed_token(self):
        client = Boostcamp()
        history = {"data": {"2026-11-29": [{"id": "one"}, {"id": "missing"}]}}
        with patch.object(client.auth, "send", return_value={"id_token": "fresh"}), \
             patch.object(client, "fetch", return_value=history), \
             patch.object(client.data, "send", return_value=response([
                 {"id": "one", "status": "done", "duration": 5633}])) as call:
            result = client.history("saved", timezone.utc, lambda token: None)
        self.assertEqual(result["2026-11-29"][0]["duration_seconds"], 5633)
        self.assertNotIn("duration_seconds", result["2026-11-29"][1])
        self.assertEqual(call.call_args.kwargs["headers"]["Authorization"], "Bearer fresh")

    def test_storage_counts_once_preserves_unknown_and_updates_idempotently(self):
        notion = MemoryNotion()
        db = sqlite3.connect(":memory:")
        self.addCleanup(db.close)
        state = State(db)
        entry = WorkingSet("Bench", "e", "Bench", "a", 1, 60, 8, None, "")
        workout = Workout("w", "upstream", "", datetime(2026, 11, 29, tzinfo=timezone.utc),
                          None, "Torso", "Gym", (entry, replace(entry, set_id="b", number=2)),
                          duration_seconds=5633)
        def run(value):
            return reconcile([value], dict(notion.rows), notion, state, dry=False,
                             report=lambda *a, **k: None, in_scope=lambda page: True)
        self.assertEqual(run(workout)["create"], 2)
        self.assertAlmostEqual(sum(p.properties[DURATION]["number"] or 0 for p in notion.rows.values()), 5633 / 60)
        self.assertTrue(all(p.meta["duration_seconds"] == 5633 for p in notion.rows.values()))
        self.assertEqual(run(workout)["unchanged"], 2)
        self.assertEqual(run(replace(workout, duration_seconds=None))["unchanged"], 2)
        self.assertEqual(run(replace(workout, duration_seconds=5000))["update"], 2)
        matched, changes = backfill_changes(notion.rows, {"upstream": 5114})
        self.assertEqual(matched, 1)
        self.assertEqual(len(changes), 2)
        for page, delta in changes:
            self.assertLessEqual(set(delta), {SOURCE, DURATION})
            notion.update(page, {**page.properties, **delta})
        self.assertEqual(backfill_changes(notion.rows, {"upstream": 5114}), (1, []))
        self.assertEqual(backfill_changes(notion.rows, {"unknown": 100}), (0, []))
