from datetime import date, datetime, timedelta, timezone
import unittest
from zoneinfo import ZoneInfo

from syncworkouts.normalize import prepare
from syncworkouts.models import Workout, WorkingSet
from syncworkouts.sync import reconcile


class State:
    def pending(self):
        return ()

    def known(self):
        return set()

    def confirm(self, keys):
        pass

    def mark(self, key):
        pass


class Notion:
    def properties(self, workout, entry, key, info):
        return info

    def create(self, properties):
        pass


class RecentWorkoutsTest(unittest.TestCase):
    def test_logged_exercise_order_is_written_alongside_set_order(self):
        def exercise(name):
            return {"name": name, "exercise_id": name, "sets": [
                {"id": name + "-set", "archived_reps": 8, "archived_weight": 40, "weight_unit": "kg"},
            ]}
        payload = {"2026-11-20": [{
            "id": "workout", "finished_at": "2026-11-20T12:00:00Z",
            "records": [exercise("High-Bar Squat (Barbell)"),
                        {"type": "Superset", "supersets": [exercise("Leg Extension"), exercise("Hanging Leg Raise")]}],
        }]}
        report = lambda *args, **kwargs: None
        workouts = prepare(payload, date(2026, 11, 20), ZoneInfo("Europe/Vienna"), {}, {}, report)
        notion = Notion()
        created = []
        notion.create = created.append
        reconcile(workouts, {}, notion, State(), dry=False, report=report, in_scope=lambda page: True)
        self.assertEqual([(row["exercise_order"], row["order"]) for row in created], [(1, 1), (2, 1), (3, 1)])

    def test_only_verified_workouts_are_returned_newest_first(self):
        start = datetime(2026, 11, 20, tzinfo=timezone.utc)
        working_set = WorkingSet("Bench press", "bench", "Bench press", "set", 1, 55, 8, None, "")
        workouts = [
            Workout(str(i), str(i), "", start + timedelta(hours=i), None, f"Workout {i}", "",
                    (working_set,), fully_mapped=i != 7)
            for i in range(8)
        ]
        workouts.append(Workout("empty", "", "", start + timedelta(hours=9), None, "Empty", "", ()))
        options = dict(report=lambda *args, **kwargs: None, in_scope=lambda page: True)
        result = reconcile(workouts, {}, Notion(), State(), dry=False, **options)
        self.assertEqual([item["id"] for item in result["recent_workouts"]], ["6", "5", "4", "3", "2"])
        self.assertEqual(result["recent_workouts"][0], {
            "id": "6", "title": "Workout 6", "startedAt": (start + timedelta(hours=6)).isoformat(), "sets": 1,
        })
        self.assertEqual(result["latest_workout_finished_at"], result["recent_workouts"][0]["startedAt"])
        self.assertEqual(result["latest_verified_session_id"], "workout:6")
        self.assertEqual(result["created_session_ids"], [f"workout:{i}" for i in range(8)])
        self.assertEqual(result["changed_session_ids"], [])
        self.assertEqual(reconcile(workouts, {}, Notion(), State(), dry=True, **options)["recent_workouts"], [])
