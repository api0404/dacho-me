"""Resolve an exact, fully checked main release package without runner polling."""

import argparse
import json
import os
from pathlib import Path
import subprocess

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


def choose_package(repo, head):
    """Return the package identity and whether publication is still pending."""
    matching = [run for run in trusted_pushes(repo, head_sha=head) if run["head_sha"] == head]
    if not matching:
        return None, True

    run = max(matching, key=lambda item: item["id"])
    if run["status"] == "completed" and run["conclusion"] != "success":
        raise RuntimeError(f"Main checks for {head} ended with {run['conclusion']} in run {run['id']}.")

    if run["status"] != "completed":
        return None, True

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
    package, pending = choose_package(repo, head)
    if pending and trusted_pushes(repo, head_sha=head):
        package, pending = choose_package(repo, head)
        if not pending:
            return package
        raise RuntimeError("Main checks are still running. Dispatch after success; MCP queues outside Actions.")
    return package


def verified_run(repo, tree):
    """The run that already passed the full checks with exactly these files, or None.

    The marker is only a hint. The run behind it has to be a successful run of
    this workflow from this repository, because anyone can open a pull request.
    """
    name = f"dacho-verified-{tree}"
    for artifact in gh_api(f"repos/{repo}/actions/artifacts", name=name, per_page=20)["artifacts"]:
        if artifact["name"] != name or artifact["expired"]:
            continue
        run = gh_api(f"repos/{repo}/actions/runs/{artifact['workflow_run']['id']}")
        if (run["path"].split("@")[0] == ".github/workflows/release.yml"
                and run["event"] in {"pull_request", "workflow_dispatch"}
                and (run.get("head_repository") or {}).get("full_name") == repo
                and run["status"] == "completed" and run["conclusion"] == "success"):
            return run["id"]
    return None


def report_verified(repo):
    """Never blocks a release: without a certain answer the full checks run."""
    try:
        tree = subprocess.check_output(["git", "rev-parse", "HEAD^{tree}"], text=True, timeout=30).strip()
        run = verified_run(repo, tree)
    except (OSError, KeyError, TypeError, ValueError, subprocess.SubprocessError) as error:
        print(f"Could not look for earlier checks: {error}")
        run = None
    print(f"These files already passed the full checks in run {run}." if run else "The full checks are needed.")
    with Path(os.environ["GITHUB_OUTPUT"]).open("a") as output:
        output.write(f"run_id={run or ''}\n")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("operation", choices=["find", "verified"])
    if parser.parse_args().operation == "verified":
        report_verified(os.environ["GITHUB_REPOSITORY"])
        return
    repo, head = os.environ["GITHUB_REPOSITORY"], os.environ["GITHUB_SHA"]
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
