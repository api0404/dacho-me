import unittest
from unittest.mock import patch

import candidate

REPO = "api0404/dacho-me"
HEAD = "a" * 40


class ReleaseCandidateTests(unittest.TestCase):
    def test_push_lookup_rejects_forks_and_other_branches_or_events(self):
        main = {"event": "push", "head_branch": "main", "head_repository": {"full_name": REPO}}
        runs = [
            main,
            {**main, "event": "pull_request"},
            {**main, "head_branch": "feature"},
            {**main, "head_repository": {"full_name": "other/dacho-me"}},
        ]
        with patch("candidate.gh_api", return_value={"workflow_runs": runs}):
            self.assertEqual(candidate.trusted_pushes(REPO, head_sha=HEAD), [main])

    def test_reuses_exact_commit_and_current_successful_attempt(self):
        run = {"id": 42, "head_sha": HEAD, "run_attempt": 2, "status": "completed", "conclusion": "success"}
        runs = [run, {**run, "id": 43, "head_sha": "b" * 40}]
        assets = [
            {"name": "dacho-release-1", "expired": False},
            {"name": "dacho-release-2", "expired": False},
        ]
        with patch("candidate.trusted_pushes", return_value=runs), patch("candidate.gh_api", return_value={"artifacts": assets}) as api:
            self.assertEqual(candidate.choose_package(REPO, HEAD), ({"run_id": 42, "name": "dacho-release-2"}, False))
            api.assert_called_once_with(f"repos/{REPO}/actions/runs/42/artifacts", name="dacho-release-2")

    def test_waits_for_pending_package_but_falls_back_after_success_with_expired_artifact(self):
        run = {"id": 42, "head_sha": HEAD, "run_attempt": 2, "status": "in_progress", "conclusion": None}
        assets = [{"name": "dacho-release-2", "expired": True}]
        with patch("candidate.trusted_pushes", return_value=[run]), patch("candidate.gh_api", return_value={"artifacts": assets}):
            self.assertEqual(candidate.choose_package(REPO, HEAD), (None, True))
            run.update(status="completed", conclusion="success")
            self.assertEqual(candidate.choose_package(REPO, HEAD), (None, False))

    def test_known_check_failure_stops_release_even_if_a_package_was_uploaded(self):
        run = {"id": 42, "head_sha": HEAD, "run_attempt": 1, "status": "completed", "conclusion": "failure"}
        with patch("candidate.trusted_pushes", return_value=[run]), patch("candidate.gh_api") as api:
            with self.assertRaisesRegex(RuntimeError, "failure in run 42"):
                candidate.choose_package(REPO, HEAD)
            api.assert_not_called()

    def test_reuses_package_from_successful_previous_attempt(self):
        run = {"id": 42, "head_sha": HEAD, "run_attempt": 2, "status": "completed", "conclusion": "success"}
        previous = {"head_sha": HEAD, "status": "completed", "conclusion": "success"}
        responses = [
            {"artifacts": []},
            {"artifacts": [{"name": "dacho-release-1", "expired": False}]},
            previous,
        ]
        with patch("candidate.trusted_pushes", return_value=[run]), patch("candidate.gh_api", side_effect=responses):
            self.assertEqual(candidate.choose_package(REPO, HEAD), ({"run_id": 42, "name": "dacho-release-1"}, False))

    def test_previous_failed_attempt_is_not_reused(self):
        run = {"id": 42, "head_sha": HEAD, "run_attempt": 2, "status": "completed", "conclusion": "success"}
        responses = [
            {"artifacts": []},
            {"artifacts": [{"name": "dacho-release-1", "expired": False}]},
            {"head_sha": HEAD, "status": "completed", "conclusion": "failure"},
        ]
        with patch("candidate.trusted_pushes", return_value=[run]), patch("candidate.gh_api", side_effect=responses):
            self.assertEqual(candidate.choose_package(REPO, HEAD), (None, False))

    def test_in_progress_artifact_is_not_promotable(self):
        run = {"id": 42, "head_sha": HEAD, "run_attempt": 1, "status": "in_progress", "conclusion": None}
        with patch("candidate.trusted_pushes", return_value=[run]), patch("candidate.gh_api") as api:
            self.assertEqual(candidate.choose_package(REPO, HEAD), (None, True))
            api.assert_not_called()
            with self.assertRaisesRegex(RuntimeError, "still running"):
                candidate.find_package(REPO, HEAD)

    def test_no_push_allows_full_validation_without_polling(self):
        with patch("candidate.trusted_pushes", return_value=[]):
            self.assertIsNone(candidate.find_package(REPO, HEAD))
