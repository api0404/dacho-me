"""Compare fixed check-in windows against a dacho.me occupancy JSON export."""

import argparse
from collections import Counter, deque
from datetime import datetime
import json
from math import ceil, exp, floor, pi, sqrt
from statistics import correlation, mean, median
from zoneinfo import ZoneInfo

from occupancy_mechanisms import mechanism_report


SLOT = 300_000
WINDOWS = range(30, 181, 5)
MEANS = (60, 75, 90, 105, 120)


def constraints(bounds, window, slack):
    # C[i] is the cumulative number of arrivals. A rolling sum in [lo, hi]
    # defines two difference constraints on C[i] and C[i-window].
    edges = [[] for _ in range(len(bounds) + window)]
    for i in range(1, len(edges)):
        edges[i].append((i - 1, 0))
    for i, bound in enumerate(bounds, window):
        if bound is None:
            continue
        low, high = bound
        edges[i].append((i - window, -max(0, low - slack)))
        if high is not None:
            edges[i - window].append((i, high + slack))
    return edges


def potentials(edges):
    """Integer feasible solution, or None when a negative cycle exists."""
    size = len(edges)
    distance = [0] * size
    depth = [0] * size
    queued = [True] * size
    queue = deque(range(size))
    while queue:
        start = queue.popleft()
        queued[start] = False
        for end, weight in edges[start]:
            candidate = distance[start] + weight
            if candidate >= distance[end]:
                continue
            distance[end] = candidate
            depth[end] = depth[start] + 1
            if depth[end] >= size:
                return None
            if not queued[end]:
                queue.append(end)
                queued[end] = True
    return distance


def fit(bounds, window, capacity):
    lo, hi = 0, capacity
    while lo < hi:
        mid = (lo + hi) // 2
        if potentials(constraints(bounds, window, mid)) is None:
            lo = mid + 1
        else:
            hi = mid
    solution = potentials(constraints(bounds, window, lo))
    return lo, solution


def observation_bounds(value, capacity, tolerance, floor_policy):
    if value is None or value == 5 and floor_policy == "unobserved":
        return None
    if value == 5 and floor_policy != "ordinary":
        return (0, 0) if floor_policy == "zero" else (0, floor(5 * capacity / 100))
    low = ceil((value - tolerance) * capacity / 100 - 1e-9)
    high = floor((value + tolerance) * capacity / 100 + 1e-9)
    return max(0, low), None if value == 100 else high


def analyse_window(values, window, name, capacity, tolerance, floor_policy):
    bounds = [observation_bounds(value, capacity, tolerance, floor_policy) for value in values]
    slack, solution = fit(bounds, window, capacity)
    rolling = [solution[i] - solution[i - window] for i in range(window, len(solution))]
    errors = []
    violations = 0
    for value, bound, count in zip(values, bounds, rolling):
        if bound is None:
            continue
        low, high = bound
        violations += count < low or (high is not None and count > high)
        predicted = min(100, 100 * count / capacity)
        if floor_policy in ("zero", "censored"):
            predicted = max(5, predicted)
        errors.append(predicted - value)
    return {
        "scenario": name,
        "minutes": window * 5,
        "compared": len(errors),
        "min_slack_people": slack,
        "min_slack_pp": round(100 * slack / capacity, 3),
        "witness_outside_bounds": violations,
        "witness_mae_pp": round(mean(map(abs, errors)), 3) if errors else None,
        "witness_rmse_pp": round(sqrt(mean(error * error for error in errors)), 3) if errors else None,
    }


def lag_evidence(values, window):
    changes = {i: b - a for i, (a, b) in enumerate(zip(values, values[1:]), 1) if a is not None and b is not None}
    pairs = [(changes[i - window], -delta) for i, delta in changes.items() if i - window in changes]
    rises, drops = zip(*pairs) if pairs else ([], [])
    return {
        "minutes": window * 5,
        "pairs": len(pairs),
        "corr_earlier_change_vs_later_drop": round(correlation(rises, drops), 4) if len(set(rises)) > 1 and len(set(drops)) > 1 else None,
        "drops": sum(drop > 0 for drop in drops),
        "drops_preceded_by_rise": sum(rise > 0 and drop > 0 for rise, drop in pairs),
    }


def zero_seeded_replay(values, capacity, window):
    """Propagate the exact recurrence after a presumed empty window."""
    activity = {}
    floor_run = 0
    anchored = False
    negatives = 0
    minimum = 0
    reconstructed = 0
    for i, value in enumerate(values):
        bound = observation_bounds(value, capacity, 0.5, "zero")
        if bound is None or bound[0] != bound[1]:
            anchored = False
            floor_run = 0
            continue
        floor_run = floor_run + 1 if bound == (0, 0) else 0
        if floor_run >= window:
            for slot in range(i - window + 1, i + 1):
                activity[slot] = 0
            anchored = True
        elif anchored:
            previous = observation_bounds(values[i - 1], capacity, 0.5, "zero")[0]
            arrivals = bound[0] - previous + activity[i - window]
            activity[i] = arrivals
            reconstructed += 1
            negatives += arrivals < 0
            minimum = min(minimum, arrivals)
    return {"minutes": window * 5, "reconstructed_slots": reconstructed,
            "negative_slots": negatives, "minimum_implied_arrivals": minimum}


def survival_sensitivity():
    # Illustration for a cohort checked in at minute zero, independently of
    # the export. For constant arrivals, occupancy scales with mean duration.
    rows = []
    for minutes in MEANS:
        for kind in ("fixed", "exponential", "weibull_shape_2"):
            def survival(age):
                if kind == "fixed":
                    return float(age < minutes)
                if kind == "exponential":
                    return exp(-age / minutes)
                return exp(-pi * (age / minutes) ** 2 / 4)
            rows.append({"mean_minutes": minutes, "distribution": kind,
                         "steady_vs_fixed_120": round(minutes / 120, 3),
                         "pulse_remaining_at_120": round(survival(120), 3)})
    return rows


def studio_report(studio, observations, capacity):
    zone = ZoneInfo(studio["time_zone"])
    def local(value):
        return datetime.fromtimestamp(value / 1000, zone)
    first, last = observations[0]["poll_slot"], observations[-1]["poll_slot"]
    positions = {row["poll_slot"]: row for row in observations}
    timeline = list(range(first, last + SLOT, SLOT))
    values = [positions[slot]["percentage"] if slot in positions else None for slot in timeline]
    changes = [(right["percentage"] - left["percentage"], local(right["poll_slot"]).isoformat())
               for left, right in zip(observations, observations[1:]) if right["poll_slot"] - left["poll_slot"] == SLOT]
    hist = Counter(row["percentage"] for row in observations)
    regular_levels = [value for value in hist if 5 < value < 100]
    capacity_matches = [cap for cap in range(1, 101) if regular_levels and all(
        abs(100 * round(p * cap / 100) / cap - p) <= 0.500000001 for p in regular_levels)]
    floors = []
    for index, value in enumerate(values):
        if value == 5 and (index == 0 or values[index - 1] != 5):
            floors.append([local(timeline[index]).isoformat(), None, 0])
        if value == 5:
            floors[-1][1] = local(timeline[index]).isoformat()
            floors[-1][2] += 1
    floor_hours = Counter(local(row["poll_slot"]).hour for row in observations if row["percentage"] == 5)
    sampling_offsets = [row["sampled_at"] - row["poll_slot"] for row in observations]
    scenarios = [
        ("5% as zero (assumption)", capacity, 0.5, "zero"),
        ("5% as censored floor", capacity, 0.5, "censored"),
        ("5% readings omitted", capacity, 0.5, "unobserved"),
        ("censored floor, double capacity", capacity * 2, 0.5, "censored"),
        ("censored floor, 100-person scale and extra 1 pp tolerance", 100, 1.5, "censored"),
    ]
    return {
        "studio": studio,
        "data": {
            "first_slot": local(first).isoformat(), "last_slot": local(last).isoformat(),
            "observations": len(observations), "expected_slots": len(timeline),
            "missing_slots": [local(slot).isoformat() for slot in timeline if slot not in positions],
            "poll_offset_seconds_min_median_max": [round(x / 1000, 3)
                                                  for x in (min(sampling_offsets), median(sampling_offsets), max(sampling_offsets))],
            "provider_hour_durations_minutes": dict(Counter((r["hour_end"] - r["hour_start"]) // 60000 for r in observations)),
            "changed_within_same_hour_consecutive": sum(
                a["hour_start"] == b["hour_start"] and a["percentage"] != b["percentage"] and b["poll_slot"] - a["poll_slot"] == SLOT
                for a, b in zip(observations, observations[1:])),
            "histogram": dict(sorted(hist.items())),
            "capacity_matches_1_to_100_excluding_5_and_100": capacity_matches,
            "floor_runs": floors, "floor_local_hours": dict(sorted(floor_hours.items())),
            "largest_drops_pp": sorted((entry for entry in changes if entry[0] < 0))[:10],
        },
        "lags": [lag_evidence(values, w // 5) for w in WINDOWS],
        "lags_excluding_floor_transitions": [lag_evidence([None if v == 5 else v for v in values], w // 5) for w in WINDOWS],
        "zero_seeded_replay": [zero_seeded_replay(values, capacity, w // 5) for w in WINDOWS],
        "fits": [analyse_window(values, w // 5, *scenario) for scenario in scenarios for w in WINDOWS],
        "physical_occupancy_sensitivity_illustrative": survival_sensitivity(),
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("export", type=argparse.FileType("r"))
    parser.add_argument("--capacity", type=int, default=25, help="Primary candidate capacity (default 25)")
    parser.add_argument("--rolling-only", action="store_true", help="Skip the extended mechanism comparison")
    args = parser.parse_args()
    if args.capacity < 1:
        parser.error("--capacity must be positive")
    data = json.load(args.export)
    if data.get("version") != 1 or data.get("time_unit") != "unix_ms":
        parser.error("Expected a v1 export from export-occupancy.py")
    reports = []
    for studio in data["studios"]:
        rows = sorted((row for row in data["observations"] if row["studio_id"] == studio["id"]),
                      key=lambda row: row["poll_slot"])
        if rows:
            report = studio_report(studio, rows, args.capacity)
            if not args.rolling_only:
                report["mechanisms"] = mechanism_report(studio, rows)
            reports.append(report)
    print(json.dumps({"primary_capacity": args.capacity, "studios": reports}, indent=2, allow_nan=False))


if __name__ == "__main__":
    main()
