import unittest
from unittest.mock import patch
from impact import plan, classify

class ImpactTests(unittest.TestCase):
    def test_scoped_frontend_includes_feature_and_shell_tests(self):
        result = plan(["client/src/features/nutrition/NutritionPage.vue", "docs/guide.md"], "pull_request")
        self.assertEqual(result["mode"], "frontend")
        self.assertIn("nutrition-smoke.mjs", result["browser"])
        self.assertIn("session-smoke.mjs", result["browser"])
        self.assertNotIn("weight-smoke.mjs", result["browser"])

    def test_provider_changes_keep_backend_validation(self):
        self.assertEqual(plan(["server/src/integrations/providers/renpho.ts",
                               "server/test/provider-adapters.test.mjs"], "pull_request")["mode"], "provider")

    def test_full_is_default_for_sensitive_unknown_and_mixed_changes(self):
        for path in ["server/migrations/9999.sql", "server/src/domains/identity/auth.ts",
                     "server/src/domains/widgets/tokens.ts", "client/src/shared/api.ts",
                     "client/package-lock.json", "server/package.json",
                     "client/src/features/settings/WidgetStudio.vue", ".github/workflows/release.yml"]:
            with self.subTest(path=path):
                self.assertEqual(plan([path], "pull_request")["mode"], "full")
        self.assertEqual(plan(["client/src/features/weight/WeightPage.vue",
                               "server/src/integrations/providers/renpho.ts"], "pull_request")["mode"], "full")
        self.assertEqual(plan([], "pull_request")["mode"], "full")
        self.assertEqual(plan(["client/src/features/weight/WeightPage.vue"], "push")["mode"], "full")
        self.assertEqual(plan(["client/src/features/weight/WeightPage.vue"], "workflow_dispatch")["mode"], "full")

    def test_actual_merge_parents_must_match_event(self):
        payload = {"pull_request": {"base": {"sha": "base"}, "head": {"sha": "head"}}}
        with patch("impact.git", side_effect=[b"base head", b"client/src/features/weight/Page.vue\0"]):
            self.assertEqual(classify("pull_request", payload, "merge")["mode"], "frontend")
        with patch("impact.git", return_value=b"other head"):
            self.assertEqual(classify("pull_request", payload, "merge")["mode"], "full")
