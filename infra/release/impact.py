"""Conservative PR-only validation plan. Main always plans full release checks."""
import json
import os
from pathlib import Path
import subprocess

FRONTEND_TESTS = {
    "nutrition": ("nutrition-smoke.mjs",),
    "weight": ("weight-smoke.mjs",),
    "training": ("training-smoke.mjs", "boostcamp-overview-smoke.mjs"),
    "boostcamp": ("training-smoke.mjs", "boostcamp-overview-smoke.mjs"),
    "places": ("places-smoke.mjs", "timeline-browser.mjs"),
    "goals": ("goals-browser.mjs",),
    "journal": ("journal-browser.mjs", "timeline-browser.mjs"),
    "analytics": ("analytics-browser.mjs",),
    "digital-activity": ("digital-activity-browser.mjs", "timeline-browser.mjs"),
    "fitness-media": ("fitness-media-browser.mjs",),
    "library": ("files-smoke.mjs", "fitness-media-browser.mjs"),
    "timeline": ("timeline-browser.mjs",),
}
BASE_BROWSER = ("frontend-smoke.mjs", "navigation-smoke.mjs", "session-smoke.mjs")
PROVIDER_PREFIX = "server/src/integrations/providers/"

def documentation(path):
    return path.startswith("docs/") or path in {"README.md", "AGENTS.md"} or (
        path.startswith("infra/") and path.endswith(".md"))

def plan(paths, event):
    """Unknown, mixed, shared, auth, schema and workflow changes fail closed."""
    full = {"mode": "full", "browser": "", "audit": "true"}
    if event != "pull_request":
        return full
    changed = {path for path in paths if not documentation(path)}
    if not changed:
        return full
    if all((path.startswith(PROVIDER_PREFIX) and path.endswith(".ts")) or
           path == "server/test/provider-adapters.test.mjs" for path in changed):
        return {"mode": "provider", "browser": "", "audit": "false"}
    selected = set(BASE_BROWSER)
    for path in changed:
        parts = path.split("/")
        if len(parts) < 5 or parts[:3] != ["client", "src", "features"] or parts[3] not in FRONTEND_TESTS:
            return full
        if not path.endswith((".vue", ".css", ".ts")):
            return full
        selected.update(FRONTEND_TESTS[parts[3]])
    return {"mode": "frontend", "browser": " ".join(sorted(selected)), "audit": "false"}

def git(*args):
    return subprocess.check_output(["git", *args], timeout=30)

def classify(event, payload, head):
    if event != "pull_request":
        return plan([], event)
    try:
        # Validate the actual synthetic merge being checked, not just the PR head.
        base = payload["pull_request"]["base"]["sha"]
        pr_head = payload["pull_request"]["head"]["sha"]
        parents = git("show", "-s", "--format=%P", head).decode().split()
        if parents != [base, pr_head]:
            return plan([], event)
        raw = git("diff", "--name-only", "--no-renames", "-z", base, head, "--")
        return plan([name.decode() for name in raw.split(b"\0") if name], event)
    except (OSError, KeyError, ValueError, subprocess.SubprocessError):
        return plan([], event)

if __name__ == "__main__":
    result = classify(os.environ["GITHUB_EVENT_NAME"],
                      json.loads(Path(os.environ["GITHUB_EVENT_PATH"]).read_text()),
                      os.environ["GITHUB_SHA"])
    print("Validation plan:", result)
    with Path(os.environ["GITHUB_OUTPUT"]).open("a") as out:
        # Three runners share the browser tests; a scoped selection fits on one.
        result["shards"] = json.dumps(["webkit", "1/2", "2/2"] if result["mode"] == "full" else ["1/1"])
        for key, value in result.items():
            print(f"{key}={value}", file=out)
