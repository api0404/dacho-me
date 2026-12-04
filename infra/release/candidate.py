"""Find a trusted release package or decide which checks a push needs."""

import argparse
import json
import os
from pathlib import Path
import re
from shutil import which
import subprocess
import time

TRAINING_PAGE = "client/src/features/training/TrainingPage.vue"
TRAINING_CSS = "client/src/features/training/training.css"
TRAINING_PATHS = {TRAINING_PAGE, TRAINING_CSS}
VUE_SCRIPT = re.compile(rb"<script\b[^>]*>.*?</script\s*>", re.DOTALL | re.IGNORECASE)


def gh_api(path, **query):
    command = ["gh", "api", "--method", "GET", path]
    for name, value in query.items():
        command.extend(["-f", f"{name}={value}"])
    return json.loads(subprocess.check_output(command, timeout=30))


def trusted_pushes(repo, **query):
    runs = gh_api(f"repos/{repo}/actions/workflows/release.yml/runs",
                  event="push", branch="main", per_page=30, **query)["workflow_runs"]
    return [
        run for run in runs
        if run["event"] == "push" and run["head_branch"] == "main"
        and (run.get("head_repository") or {}).get("full_name") == repo
    ]


def git(*args):
    return subprocess.check_output(["git", *args], timeout=30)


def training_only(base, head):
    names = git("diff", "--name-only", "--no-renames", "-z", base, head, "--")
    paths = {name.decode() for name in names.split(b"\0") if name}
    if not paths or not paths <= TRAINING_PATHS:
        return False
    if TRAINING_PAGE not in paths:
        return True
    before, after = (VUE_SCRIPT.findall(git("show", f"{ref}:{TRAINING_PAGE}")) for ref in (base, head))
    return bool(before) and before == after


def fast_scope(repo, head):
    for run in trusted_pushes(repo, status="success"):
        base = run["head_sha"]
        if base == head or run["conclusion"] != "success":
            continue
        ancestor = subprocess.run(
            ["git", "merge-base", "--is-ancestor", base, head], timeout=30,
        )
        if ancestor.returncode == 0:
            print(f"Comparing {head} with fully checked main commit {base}.")
            return training_only(base, head)
    return False


def choose_package(repo, head):
    """Return the package identity and whether publication is still pending."""
    matching = [run for run in trusted_pushes(repo, head_sha=head) if run["head_sha"] == head]
    if not matching:
        return None, True

    run = max(matching, key=lambda item: item["id"])
    if run["status"] == "completed" and run["conclusion"] != "success":
        raise RuntimeError(f"Main checks for {head} ended with {run['conclusion']} in run {run['id']}.")

    name = f"dacho-release-{run['run_attempt']}"
    artifacts = gh_api(f"repos/{repo}/actions/runs/{run['id']}/artifacts", name=name)["artifacts"]
    if any(artifact["name"] == name and not artifact["expired"] for artifact in artifacts):
        return {"run_id": run["id"], "name": name}, False
    # Re-running only skipped or failed jobs can increment run_attempt without
    # publishing a new package. Only fall back to an artifact from a verified,
    # successful earlier attempt of this exact push run and commit.
    if run["status"] == "completed" and run["conclusion"] == "success":
        for attempt in range(run["run_attempt"] - 1, 0, -1):
            previous_name = f"dacho-release-{attempt}"
            previous_assets = gh_api(
                f"repos/{repo}/actions/runs/{run['id']}/artifacts", name=previous_name,
            )["artifacts"]
            if not any(asset["name"] == previous_name and not asset["expired"] for asset in previous_assets):
                continue
            previous = gh_api(f"repos/{repo}/actions/runs/{run['id']}/attempts/{attempt}")
            if (previous["head_sha"] == head and previous["status"] == "completed"
                    and previous["conclusion"] == "success"):
                return {"run_id": run["id"], "name": previous_name}, False
    return None, run["status"] != "completed"


def find_package(repo, head):
    # Push runs can take several seconds to register. If a run exists, wait
    # for its gate instead of starting duplicate tests in this workflow.
    for attempt in range(120):
        package, pending = choose_package(repo, head)
        if package or not pending:
            return package
        if attempt == 5 and not trusted_pushes(repo, head_sha=head):
            return None
        time.sleep(5)
    raise TimeoutError(f"Timed out waiting for the checked package for {head}.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=["scope", "find"])
    operation = parser.parse_args().operation
    repo, head = os.environ["GITHUB_REPOSITORY"], os.environ["GITHUB_SHA"]
    if operation == "scope":
        try:
            fast = all(which(tool) for tool in ("pdfinfo", "pdftotext")) and fast_scope(repo, head)
        except (subprocess.SubprocessError, ValueError):
            print("Using full validation because the change scope could not be verified.")
            fast = False
        outputs = {"fast": str(fast).lower()}
    else:
        outputs = find_package(repo, head)
        if outputs is None:
            print("No reusable package is available. This run will build and fully check the commit.")
            return
        print(f"Using the checked package for {head} from push run {outputs['run_id']}.")
    with Path(os.environ["GITHUB_OUTPUT"]).open("a", encoding="utf-8") as file:
        for key, value in outputs.items():
            print(f"{key}={value}", file=file)


if __name__ == "__main__":
    main()
