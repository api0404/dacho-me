import json
import unittest
from copy import deepcopy
from datetime import timezone
from unittest.mock import patch

from syncworkouts.boostcamp import Boostcamp
from syncworkouts.program_sync import read_program


def fixture():
    exercise = {"id": "squat", "name": "Squat", "uniq": "a", "muscles": ["quads"],
                "sets": [{"target_min": 6, "target_max": 8, "target_type": "reps",
                          "intensity": [1, 2], "intensity_unit": "RIR"}]}
    workouts = [{"id": "w1", "week": 1, "day": 1, "name": "A", "exercises": [exercise]},
                {"id": "w2", "week": 2, "day": 1, "name": "A", "exercises": [exercise]}]
    variant = {"name": "Default", "weeks": [{"days": [{}]}, {"days": [{}]}], "workouts": workouts}
    pull = {"data": {"paged": {"user_program": {"hasMore": False,
             "updated": [{"id": "p", "title": "Plan", "variations": json.dumps([variant])}]}}}}
    home = {"data": [{"status": "doing", "program_id": "p", "program_log_id": "e",
                     "nextWorkout": {"week": 2, "day": 1, "exercises": [deepcopy(exercise)]}}]}
    return pull, home


class ProgramSyncTests(unittest.TestCase):
    def test_imports_fixed_rpe_and_rpe_ranges_across_weeks(self):
        pull, home = fixture()
        own = pull["data"]["paged"]["user_program"]["updated"][0]
        variations = json.loads(own["variations"])
        workouts = variations[0]["workouts"]
        workouts[0]["exercises"][0]["sets"] = [
            {"target": 8, "target_type": "reps", "target_unit": "minutes",
             "intensity": 8.5, "intensity_unit": "RPE"},
        ]
        ranged = {"target": 0, "target_min": 6, "target_max": 8, "target_type": "reps_range",
                  "target_unit": "minutes", "intensity": [8, 9], "intensity_unit": "RPE_range"}
        workouts[1]["exercises"][0]["sets"] = [ranged]
        home["data"][0]["nextWorkout"]["exercises"][0]["sets"] = [ranged]
        own["variations"] = json.dumps(variations)

        result = read_program(pull, home)
        self.assertEqual(result["state"], "verified")
        sets = [w["exercises"][0]["sets"][0] for w in result["plan"]["snapshot"]["workouts"]]
        self.assertEqual([s["intensity"] for s in sets], [[8.5], [8, 9]])
        self.assertEqual([s["intensityUnit"] for s in sets], ["RPE", "RPE_range"])
        self.assertEqual([s["targetType"] for s in sets], ["reps", "reps_range"])

    def test_imports_program_even_without_workout_history(self):
        pull, home = fixture()
        client = Boostcamp()
        with patch.object(client.auth, "send", return_value={"id_token": "fresh"}), \
             patch.object(client, "fetch", return_value={"data": {}}), \
             patch.object(client.data, "send", side_effect=[pull, home]) as send:
            self.assertEqual(client.history("saved", timezone.utc, lambda _: None, sync_program=True), {})
        self.assertEqual(client.program_result["state"], "verified")
        self.assertEqual([c.kwargs["headers"]["Authorization"] for c in send.call_args_list],
                         ["Bearer fresh", "FirebaseIdToken:fresh"])

    def test_decodes_own_plan_and_verifies_next_workout(self):
        pull, home = fixture()
        result = read_program(pull, home)
        self.assertEqual(result["state"], "verified")
        self.assertEqual(result["plan"]["week"], 2)
        self.assertEqual(len(result["plan"]["snapshot"]["workouts"]), 2)

    def test_never_overwrites_for_mismatch_or_partial_data(self):
        pull, home = fixture()
        home["data"][0]["nextWorkout"]["exercises"][0]["sets"][0]["target_min"] = 10
        self.assertEqual(read_program(pull, home)["state"], "unavailable")
        pull, home = fixture()
        pull["data"]["paged"]["user_program"]["hasMore"] = True
        self.assertEqual(read_program(pull, home)["reason"], "incomplete_programs")

    def test_active_program_id_must_match_own_program(self):
        pull, home = fixture()
        home["data"][0]["program_id"] = "catalog"
        self.assertEqual(read_program(pull, home)["reason"], "active_program_not_in_own_programs")

    def test_own_program_without_workout_ids_uses_unique_positions(self):
        pull, home = fixture()
        own = pull["data"]["paged"]["user_program"]["updated"][0]
        variations = json.loads(own["variations"])
        workouts = variations[0]["workouts"]
        workouts[0].pop("id")
        workouts[1]["id"] = ""
        own["variations"] = json.dumps(variations)
        result = read_program(pull, home)
        self.assertEqual(result["state"], "verified")
        self.assertEqual([w["id"] for w in result["plan"]["snapshot"]["workouts"]],
                         ["week:1:day:1", "week:2:day:1"])

    def test_duplicate_positions_still_rejected(self):
        pull, home = fixture()
        own = pull["data"]["paged"]["user_program"]["updated"][0]
        variations = json.loads(own["variations"])
        workouts = variations[0]["workouts"]
        workouts[1]["week"] = workouts[0]["week"]
        own["variations"] = json.dumps(variations)
        self.assertEqual(read_program(pull, home)["reason"], "duplicate_workout")
