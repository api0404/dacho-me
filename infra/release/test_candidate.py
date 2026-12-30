from pathlib import Path
import subprocess
import tempfile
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


class VerifiedTreeTests(unittest.TestCase):
    tree = "c" * 40
    artifact = {"name": f"dacho-verified-{'c' * 40}", "expired": False, "workflow_run": {"id": 7}}
    checked = {"id": 7, "path": ".github/workflows/release.yml", "event": "pull_request",
               "head_repository": {"full_name": REPO}, "status": "completed", "conclusion": "success"}

    def lookup(self, artifact=None, run=None):
        responses = [{"artifacts": [{**self.artifact, **(artifact or {})}]}, {**self.checked, **(run or {})}]
        with patch("candidate.gh_api", side_effect=responses):
            return candidate.verified_run(REPO, self.tree)

    def test_accepts_full_checks_of_the_same_files_from_this_repository(self):
        self.assertEqual(self.lookup(), 7)
        self.assertEqual(self.lookup(run={"event": "workflow_dispatch"}), 7)

    def test_rejects_every_run_that_does_not_prove_the_checks(self):
        for change in ({"head_repository": {"full_name": "other/dacho-me"}}, {"head_repository": None},
                       {"path": ".github/workflows/other.yml"}, {"event": "push"},
                       {"conclusion": "failure"}, {"status": "in_progress", "conclusion": None}):
            with self.subTest(change=change):
                self.assertIsNone(self.lookup(run=change))

    def test_rejects_expired_markers_and_other_files(self):
        self.assertIsNone(self.lookup(artifact={"expired": True}))
        self.assertIsNone(self.lookup(artifact={"name": "dacho-verified-" + "d" * 40}))

    def test_failed_lookup_asks_for_the_full_checks(self):
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder, "output")
            with patch.dict("os.environ", {"GITHUB_OUTPUT": str(output)}), \
                    patch("candidate.subprocess.check_output", return_value=self.tree + "\n"), \
                    patch("candidate.verified_run", side_effect=subprocess.CalledProcessError(1, "gh")):
                candidate.report_verified(REPO)
            self.assertEqual(output.read_text(), "run_id=\n")
