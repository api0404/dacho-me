#!/usr/bin/env bash
set -euo pipefail

# The test runners install their tools while the build is still running. This
# waits for the build job of the same run and downloads its archive to FOLDER.
folder="${1:?folder}"
run="repos/$GITHUB_REPOSITORY/actions/runs/$GITHUB_RUN_ID"
for ((try = 0; try < 200; try++)); do
  # A failed request counts as "not finished yet".
  state="$(gh api "$run/jobs?per_page=100" --jq '.jobs[] | select(.name == "build") | .conclusion // "running"' || true)"
  case "$state" in
    success)
      # After "Re-run failed jobs" the archive still carries the earlier attempt.
      name="$(gh api "$run/artifacts?per_page=100" --jq \
        '[.artifacts[] | select(.name | test("^dacho-(release|build)-[0-9]+$"))] | max_by(.id) | .name')"
      gh run download "$GITHUB_RUN_ID" --repo "$GITHUB_REPOSITORY" --name "$name" --dir "$folder"
      echo "Using $name"
      exit 0 ;;
    '' | running) sleep 3 ;;
    *) echo "The build ended with: $state" >&2; exit 1 ;;
  esac
done
echo "The build did not finish in time" >&2
exit 1
