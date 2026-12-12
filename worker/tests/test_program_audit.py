import unittest
from unittest.mock import Mock

from syncworkouts.program_audit import shape, detail_candidates, inspect_program_api, pull_program_sections
from syncworkouts.transport import APIError


class ProgramAuditTests(unittest.TestCase):
    def test_shape_does_not_expose_values_or_dynamic_identifiers(self):
        value = {"data": {"rows": [{"id": "secret-id", "name": "private name",
                                    "status": "doing", "token": "secret-token",
                                    "custom": {"12345678-private": "secret"}}]}}
        result = shape(value)
        rendered = str(result)
        for secret in ("secret-id", "private name", "secret-token", "12345678-private"):
            self.assertNotIn(secret, rendered)
        self.assertIn("doing", rendered)
        self.assertIn("$.data.rows[].custom.*", rendered)
        self.assertLessEqual(len(shape({str(i): i for i in range(1000)}, limit=3)), 3)

    def test_pull_does_not_inspect_workout_logs_or_profile(self):
        payload = {"data": {"paged": {"program_workout_log": {"private": 1},
                                    "user_program": {"updated": []},
                                    "user": {"private": 2}},
                            "profile": {"private": 3}}}
        result = pull_program_sections(payload)
        self.assertEqual(result["paged"]["user_program"], {"decoded": [], "hasMore": None})
        self.assertNotIn("private", str(result))

    def test_own_program_json_is_decoded_for_schema_discovery(self):
        payload = {"data": {"paged": {"user_program": {
            "hasMore": False,
            "updated": [{"id": "private-id", "title": "private title",
                         "weeks": '[{"days":[{}]}]',
                         "weekdays": "[]",
                         "variations": '[{"workouts":[{"week":1,"day":1,"name":"private workout"}]}]'}]
        }}}}
        section = pull_program_sections(payload)["paged"]["user_program"]
        self.assertIs(section["hasMore"], False)
        self.assertEqual(section["decoded"][0]["variations"][0]["workouts"][0]["week"], 1)
        rendered = str(shape(section))
        self.assertIn("workouts", rendered)
        for value in ("private-id", "private title", "private workout"):
            self.assertNotIn(value, rendered)

    def test_candidates_use_explicit_program_ids_and_prefer_active(self):
        payload = {"data": {"rows": [
            {"id": "enrollment-only", "status": "doing"},
            {"program_id": "old", "status": "done"},
            {"program_id": "current", "is_active": True},
            {"program_id": "other", "status": "done"},
            {"program_id": "current", "status": "doing"},
        ]}}
        self.assertEqual(detail_candidates(payload), ["current", "old"])

    def test_probe_uses_read_endpoints_and_contains_failures(self):
        http = Mock()
        http.send.side_effect = [
            APIError("Boostcamp", 403),
            {"data": {"rows": [{"program_id": "private-id", "status": "doing"}]}},
            {"data": {"weeks": [{"days": []}]}},
        ]
        audit = inspect_program_api(http, "secret-token", 60, {"data": {}})
        self.assertEqual([s["status"] for s in audit["sources"]], ["ok", "unavailable", "ok", "ok"])
        self.assertEqual(http.send.call_args_list[-1].args[2], {"id": "private-id"})
        self.assertNotIn("private-id", str(audit))
        self.assertNotIn("secret-token", str(audit))
