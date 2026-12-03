from dataclasses import replace
from datetime import datetime, timezone
import json
import unittest

from syncworkouts.models import WorkingSet, Workout
from syncworkouts.notion import Notion, Page, SOURCE, plain
from syncworkouts.sync import match_sets, reconcile

from test_recent_workouts import State


class SetMatchingTest(unittest.TestCase):
    def setUp(self):
        first = WorkingSet("Lateral Raise (Cable)", "raise", "Lateral Raise (Cable)", "repeated", 1,
                           6, 16, None, "", exercise_order=5)
        self.old = [first, replace(first, number=2, reps=15)]
        self.incoming = [first, replace(first, number=2, reps=14), replace(first, number=3, reps=13)]
        self.workout = Workout("workout", "workout-id", "slot", datetime(2026, 12, 2, tzinfo=timezone.utc),
                               "Torso A", "Week 5 · Day 1", "Gym", tuple(self.incoming))
        self.notion = Notion("")
        self.pages = {}
        for entry in self.old:
            key = f"original-{entry.number}"
            meta = {"workout": "workout", "workout_id": "workout-id", "exercise": entry.exercise,
                    "exercise_id": entry.exercise_id, "exercise_order": entry.exercise_order,
                    "order": entry.number, "set_id": entry.set_id, "signature": entry.signature}
            props = self.notion.properties(self.workout, entry, key, meta)
            self.pages[key] = Page(key, key, meta, props)

    def test_expanded_duplicate_id_group_updates_existing_page_and_adds_one(self):
        inspected = []

        def capture(method, path, body=None, **options):
            inspected.append((method, path, body))
            return {"object": "page", "id": "new"}

        self.notion.send = capture
        options = dict(dry=False, report=lambda *args, **kwargs: None, in_scope=lambda page: True)
        result = reconcile([self.workout], self.pages, self.notion, State(), **options)
        self.assertEqual((result["create"], result["retained_without_match"]), (1, 0))
        patches = {path: body for method, path, body in inspected if method == "PATCH"}
        self.assertEqual(patches["/pages/original-2"]["properties"]["Wiederholungen"], {"number": 14})
        new_props, = (body["properties"] for method, _, body in inspected if method == "POST")
        self.assertEqual(new_props["Satznummer"], {"number": 3})
        self.assertEqual(result["recent_workouts"][0]["sets"], 3)

        after = {}
        for method, path, body in inspected:
            props = body["properties"]
            key = plain(props["Boostcamp-ID"]["rich_text"]) if method == "POST" else path.split("/")[-1]
            props = {**(self.pages[key].properties if key in self.pages else {}), **props}
            metadata = json.loads(plain(props[SOURCE]["rich_text"]))
            after[key] = Page(key, key, metadata, props)
        inspected.clear()
        second = reconcile([self.workout], after, self.notion, State(), **options)
        self.assertEqual(inspected, [])
        self.assertEqual(second["unchanged"], 3)

    def test_set_marked_finished_after_first_sync_can_repeat_previous_measurements(self):
        first, second = self.old
        newly_finished = replace(second, number=3)

        matches, unresolved = match_sets([first, second, newly_finished], list(self.pages.values()))

        self.assertFalse(unresolved)
        self.assertEqual({number: page.key for number, page in matches.items()}, {1: "original-1", 2: "original-2"})

    def test_keeps_ambiguous_growth_for_review(self):
        first, second, third = self.incoming
        for entries in (
            [replace(first, reps=19), second, third],
            [first, replace(second, set_id="different"), third],
            [first, replace(second, exercise_order=6), third],
        ):
            with self.subTest(entries=entries):
                _, unresolved = match_sets(entries, list(self.pages.values()))
                self.assertTrue(unresolved)

    def test_exact_value_match_can_preserve_a_set_that_moved(self):
        first, second, third = self.incoming
        matches, unresolved = match_sets([first, second, replace(third, reps=15)], list(self.pages.values()))
        self.assertFalse(unresolved)
        self.assertEqual({number: page.key for number, page in matches.items()}, {1: "original-1", 3: "original-2"})
