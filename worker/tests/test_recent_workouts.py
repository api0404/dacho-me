from datetime import date
import unittest
from zoneinfo import ZoneInfo

from syncworkouts.normalize import prepare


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
        self.assertEqual(len(workouts), 1)
        self.assertEqual([(row.exercise_order, row.number) for row in workouts[0].sets], [(1, 1), (2, 1), (3, 1)])
