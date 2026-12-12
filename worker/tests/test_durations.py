from datetime import timezone
import unittest
from unittest.mock import patch

from syncworkouts.boostcamp import Boostcamp, validate_durations
from syncworkouts.transport import SyncError


def response(rows, more=False):
    return {"data": {"paged": {"program_workout_log": {"updated": rows, "hasMore": more}}}}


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
                 {"id": "one", "status": "done", "duration": 5633,
                  "program_id": "plan", "program_log_id": "enrollment", "week": 0, "day": 0}])) as call:
            result = client.history("saved", timezone.utc, lambda token: None)
        self.assertEqual(result["2026-11-29"][0]["duration_seconds"], 5633)
        self.assertNotIn("duration_seconds", result["2026-11-29"][1])
        self.assertEqual(result["2026-11-29"][0]["_program_log"]["program_log_id"], "enrollment")
        self.assertNotIn("_program_log", result["2026-11-29"][1])
        self.assertEqual(call.call_args.kwargs["headers"]["Authorization"], "Bearer fresh")
