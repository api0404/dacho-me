"""Constrained reconstruction of studio counts from MySports snapshots."""

from bisect import bisect_left, bisect_right
from collections import Counter
from dataclasses import asdict, dataclass, replace
from datetime import datetime
import heapq
from itertools import groupby
from math import ceil, floor, sqrt
from statistics import mean
from zoneinfo import ZoneInfo


MINUTE = 60_000
ERROR_COST = 100
ARRIVAL_COST = 20
EARLY_COST = 200
NEAR_DUE = (5, 10, 15, 20, 30, 60)


@dataclass(frozen=True)
class Model:
    capacity: int
    duration: int
    batch: int = 0
    phase: int = 0
    rounded: int = 0
    reset: bool = False
    floor: bool = True
    publication: int = 0
    lag: int = 0
    early: bool = False
    overnight_floor_until: int = 0
    quantum: int = 1

    def complexity(self):
        return sum(bool(value) for value in (self.batch, self.phase, self.rounded, self.reset,
                    self.floor, self.publication, self.lag, self.early,
                    self.overnight_floor_until, self.quantum != 1))


def floor_at(t, period, phase=0):
    return (t - phase) // period * period + phase if period else t


def count_bounds(percentage, capacity, tolerance, minimum_display, quantum):
    if minimum_display and percentage == 5:
        # A display floor censors all counts that quantize to 5% or below.
        upper = (floor(5 / quantum) + .5) * quantum
        return 0, ceil(upper * capacity / 100) - 1
    first = ceil((percentage - tolerance) / quantum)
    last = floor((percentage + tolerance) / quantum)
    lo = max(0, ceil((first - .5) * quantum * capacity / 100))
    hi = None if percentage == 100 else ceil((last + .5) * quantum * capacity / 100) - 1
    return lo, hi


def snapshots(rows, model, zone, timestamp, tolerance):
    def effective(row):
        return floor_at(row[timestamp] - model.lag * MINUTE, model.publication * MINUTE)

    result = []
    midnight = 0
    next_date = None
    for t, group in groupby(rows, key=effective):
        group = list(group)
        day = datetime.fromtimestamp(t / 1000, zone)
        if day.date() != next_date:
            next_date = day.date()
            midnight = int(day.replace(hour=0, minute=0, second=0, microsecond=0).timestamp() * 1000)
        cutoff = floor_at(t, model.batch * MINUTE, model.phase * MINUTE) - model.duration * MINUTE
        coarse = abs(model.rounded) * MINUTE
        if coarse:
            # Negative settings test nearest rounding rather than rounding down.
            cutoff = floor_at(cutoff, coarse) + coarse - 1
            if model.rounded < 0:
                cutoff -= coarse // 2
        mask = day.hour < model.overnight_floor_until
        bounds = [(0, None) if mask else count_bounds(row["percentage"], model.capacity, tolerance,
                  model.floor, model.quantum) for row in group]
        result.append((t, cutoff, midnight, group, bounds, mask))
    return result


def distance(value, bound):
    low, high = bound
    return max(0, low - value) + (max(0, value - high) if high is not None else 0)


def screen(points, model):
    # A causal, sparse replay for shortlisting only. The refined optimizer can
    # move arrivals anywhere between observations and anticipate later samples.
    cohorts = []
    mistakes = 0.0
    arrivals = 0
    early = 0
    active = 0
    for i, (t, cutoff, midnight, rows, bounds, mask) in enumerate(points):
        threshold = max(cutoff, midnight - 1) if model.reset else cutoff
        cohorts = [(start, amount) for start, amount in cohorts if start > threshold]
        active = sum(amount for _, amount in cohorts)
        target = min(bound[0] for bound in bounds)
        if target > active:
            addition = target - active
            # Initial visitors have unknown ages. Distribute that first cohort
            # over the preceding window for screening rather than dating it all now.
            if i == 0:
                times = range(max(threshold + 1, t - (model.duration - 1) * MINUTE), t + 1, 5 * MINUTE)
                times = list(times)
                for person in range(addition):
                    cohorts.append((times[person * len(times) // addition], 1))
            else:
                cohorts.append((t, addition))
                arrivals += addition
            active = target
        if model.early:
            upper = min((hi for _, hi in bounds if hi is not None), default=active)
            excess = max(0, active - upper)
            early += excess
            active -= excess
            while excess:
                stamp, amount = cohorts[-1]
                take = min(excess, amount)
                excess -= take
                if take == amount:
                    cohorts.pop()
                else:
                    cohorts[-1] = (stamp, amount - take)
        mistakes += sum(distance(active, bound) for bound in bounds)
        if mask:
            mistakes += sum(abs(row["percentage"] - 5) * model.capacity / 100 for row in rows)
    count = sum(len(point[3]) for point in points)
    return score(mistakes, arrivals, early, count, model)


def score(mistakes, arrivals, early, observations, model):
    cost = ERROR_COST * mistakes + ARRIVAL_COST * arrivals + EARLY_COST * early
    return cost / observations / model.capacity + model.complexity() * 0.1


class Flow:
    def __init__(self, size):
        self.edges = [[] for _ in range(size)]

    def edge(self, start, end, cap, cost):
        forward = [end, cap, cost, len(self.edges[end])]
        self.edges[start].append(forward)
        self.edges[end].append([start, 0, -cost, len(self.edges[start]) - 1])
        return forward

    def send(self, demand):
        """Successive shortest paths with integral residual capacity."""
        size = len(self.edges)
        target = size - 1
        inf = float("inf")
        # Forward arcs are acyclic before the first augmentation.
        potential = [inf] * size
        potential[0] = 0
        for start, edges in enumerate(self.edges):
            for end, cap, cost, _ in edges:
                if cap and potential[start] + cost < potential[end]:
                    potential[end] = potential[start] + cost
        remaining = demand
        while remaining:
            dist = [inf] * size
            previous = [None] * size
            dist[0] = 0
            queue = [(0, 0)]
            while queue:
                current, start = heapq.heappop(queue)
                if current != dist[start]:
                    continue
                for index, (end, cap, cost, _) in enumerate(self.edges[start]):
                    if not cap:
                        continue
                    candidate = current + cost + potential[start] - potential[end]
                    if candidate < dist[end]:
                        dist[end] = candidate
                        previous[end] = (start, index)
                        heapq.heappush(queue, (candidate, end))
            if previous[target] is None:
                raise RuntimeError("Insufficient flow capacity")
            for node, value in enumerate(dist):
                if value < inf:
                    potential[node] += value
            amount = remaining
            node = target
            while node:
                start, index = previous[node]
                amount = min(amount, self.edges[start][index][1])
                node = start
            node = target
            while node:
                start, index = previous[node]
                edge = self.edges[start][index]
                edge[1] -= amount
                self.edges[node][edge[3]][1] += amount
                node = start
            remaining -= amount


def idle_arcs(flow, index, slots, bounds):
    # Each unit crossing this time cut is either idle on an adjacent arc or
    # active on a visit arc. Error is convex in the integer active count.
    losses = [sum(distance(slots - idle, bound) for bound in bounds) for idle in range(slots + 1)]
    costs = [(after - before) * ERROR_COST for before, after in zip(losses, losses[1:])]
    for cost, group in groupby(costs):
        flow.edge(index, index + 1, sum(1 for _ in group), cost)


def visit_arcs(points, model):
    times, cutoffs, days = zip(*(point[:3] for point in points))
    # Arrival time is only identifiable up to intervals bounded by a
    # publication time, an inverse checkout cutoff, or a local midnight.
    boundaries = set(times) | set(cutoffs)
    if model.reset:
        boundaries |= {day - 1 for day in days}
    options = {}
    for arrival in sorted(boundaries):
        start = bisect_left(times, arrival)
        if start == len(times):
            break
        auto_end = bisect_left(cutoffs, arrival, lo=start)
        reset_end = bisect_right(days, arrival, lo=start) if model.reset else len(times)
        end = min(auto_end, reset_end)
        if start >= end:
            continue
        reason = "reset" if reset_end < auto_end else "automatic"
        options.setdefault((start, end, reason), arrival)
    return options


def reconstruct(points, model, early_cost=EARLY_COST):
    size = len(points)
    slots = 2 * model.capacity
    flow = Flow(size + 1)
    for i, (_, _, _, _, bounds, _) in enumerate(points):
        idle_arcs(flow, i, slots, bounds)
    legs = visit_arcs(points, model)
    if model.early:
        for (start, end, _), arrival in list(legs.items()):
            for departure in range(start + 1, end):
                legs.setdefault((start, departure, "early"), arrival)
    edges = {}
    for (start, end, reason), arrival in legs.items():
        cost = ARRIVAL_COST * (start != 0) + early_cost * (reason == "early")
        edges[start, end, reason] = flow.edge(start, end, slots, cost)
    flow.send(slots)
    movement = [Counter() for _ in points]
    for (start, end, reason), edge in edges.items():
        used = slots - edge[1]
        if used:
            movement[start]["initial" if start == 0 else "arrivals"] += used
            if end < size:
                movement[end][reason] += used

    result = []
    active = 0
    for point, events in zip(points, movement):
        t, _, _, rows, bounds, mask = point
        departures = sum(events[key] for key in ("automatic", "reset", "early"))
        assert departures <= active
        active += events["initial"] + events["arrivals"] - departures
        assert 0 <= active <= slots
        predicted = min(100, model.quantum * floor(100 * active / (model.capacity * model.quantum) + .5))
        if model.floor:
            predicted = max(5, predicted)
        # 5% is a censored provider display in this candidate, including the
        # 4% single-person level on a 25-person scale.
        if mask:
            predicted = 5
        result.append({"effective_ms": t, "samples_ms": [row["sampled_at"] for row in rows],
                       "reported_pct": [row["percentage"] for row in rows],
                       "model_pct": predicted, "active_checkins": active,
                       "arrivals": events["arrivals"], "initial": events["initial"],
                       "automatic_departures": events["automatic"], "reset_departures": events["reset"],
                       "early_departures": events["early"],
                       "correction_units": (sum(abs(row["percentage"] - 5) * model.capacity / 100 for row in rows)
                                            if mask else sum(distance(active, bound) for bound in bounds))})
    return result


def metrics(series, model):
    samples = [(value, row["model_pct"]) for row in series for value in row["reported_pct"]]
    errors = [abs(observed - modelled) for observed, modelled in samples]
    if not errors:
        return None
    unexplained = sum(after[0] - before[0] != after[1] - before[1]
                      for before, after in zip(samples, samples[1:]))
    counts = {key: sum(row[key] for row in series) for key in (
        "initial", "arrivals", "automatic_departures", "reset_departures", "early_departures", "correction_units")}
    return {
        "observations": len(errors), "mae_pp": round(mean(errors), 4),
        "rmse_pp": round(sqrt(mean(error * error for error in errors)), 4), "max_error_pp": max(errors),
        "exact_percent": round(100 * errors.count(0) / len(errors), 2),
        "unexplained_changes": unexplained, "corrected_snapshots": sum(row["correction_units"] > 0 for row in series),
        "early_departure_intervals": sum(row["early_departures"] > 0 for row in series),
        "reset_intervals": sum(row["reset_departures"] > 0 for row in series),
        **counts,
        "complexity": model.complexity(),
        "score": round(score(counts["correction_units"], counts["arrivals"], counts["early_departures"], len(errors), model), 5),
    }


def candidate_models():
    groups = {}
    def add(family, model):
        groups.setdefault(family, set()).add(model)

    for cap in (25, 50, 100):
        for duration in range(30, 181, 5):
            model = Model(cap, duration)
            add("timer", model)
            add("timer with midnight reset", replace(model, reset=True))
            if cap == 25:
                for interval in NEAR_DUE:
                    add("batched checkout", replace(model, batch=interval))
                for interval in (5, 10, 15, 20, 30):
                    add("rounded arrival timestamp", replace(model, rounded=interval))
        for delay in range(0, 31, 5):
            for batch in (0, *NEAR_DUE):
                for reset in (False, True):
                    model = Model(cap, 120 + delay, batch=batch, reset=reset)
                    add("120-minute timer with processing changes", model)
                    add("120-minute timer with early exits", replace(model, early=True))
        add("literal percentage, no floor", Model(cap, 120, floor=False))
        for duration in (45, 60, 90, 120, 150, 180):
            for reset in (False, True):
                add("timer with early exits", Model(cap, duration, reset=reset, early=True))
        for batch in NEAR_DUE:
            for phase in range(5, batch, 5):
                add("batched checkout phase", Model(cap, 120, batch=batch, phase=phase, reset=True))
            for rounded in (5, 15, 30):
                add("rounded and batched 120-minute timer", Model(cap, 120, batch=batch, rounded=rounded, reset=True))
        for rounded in (-5, -10, -15, -20, -30):
            add("nearest-rounded arrival timestamp", Model(cap, 120, rounded=rounded))
        for hour in (5, 6, 7):
            for reset in (False, True):
                add("scheduled overnight display minimum", Model(cap, 120, reset=reset, overnight_floor_until=hour))
        for duration in (45, 90, 120, 130):
            add("four-point display quantization", Model(cap, duration, quantum=4))
        for minutes in (5, 10, 15, 20, 30, 60):
            add("publication snapshots", Model(cap, 120, publication=minutes, reset=True))
        for lag in (5, 10, 15, 20, 25, 30):
            add("publication lag", Model(cap, 120, lag=lag, reset=True))
    return groups


def model_key(model):
    return tuple(asdict(model).values())


def mechanism_report(studio, rows):
    zone = ZoneInfo(studio["time_zone"])
    last_day = datetime.fromtimestamp(rows[-1]["sampled_at"] / 1000, zone).date()
    split = next(i for i, row in enumerate(rows)
                 if datetime.fromtimestamp(row["sampled_at"] / 1000, zone).date() == last_day)
    if min(split, len(rows) - split) < 40:
        split = int(len(rows) * 0.65)
    periods = {"selection": rows[:split], "validation": rows[split:]}
    if min(map(len, periods.values())) < 12:
        return {"error": "Insufficient observations for a chronological comparison."}

    groups = candidate_models()
    scores = {}
    screened = {}
    finalists = {}
    for family, models in groups.items():
        for model in models:
            if model not in scores:
                scores[model] = screen(snapshots(periods["selection"], model, zone, "sampled_at", .5), model)
        ordered = sorted(models, key=lambda model: (scores[model], model.complexity(), model_key(model)))
        screened[family] = [{"model": asdict(model), "screen_score": round(scores[model], 5)} for model in ordered]
        for cap in (25, 50, 100):
            best = next((model for model in ordered if model.capacity == cap), None)
            if best:
                finalists.setdefault(best, []).append(family)
    for cap in (25, 50, 100):
        for reset in (False, True):
            for early in (False, True):
                model = Model(cap, 120, reset=reset, early=early)
                finalists.setdefault(model, []).append("pre-specified 120-minute control")
        for duration in (30, 45, 90, 105, 130, 180):
            finalists.setdefault(Model(cap, duration), []).append("unbatched duration control")
    for delay in range(0, 31, 5):
        finalists.setdefault(Model(25, 120 + delay), []).append("120-minute delay control at capacity 25")
    for cap in (50, 100):
        for duration in (120, 130):
            for early in (False, True):
                finalists.setdefault(Model(cap, duration, quantum=4, early=early), []).append("quantized timer control")

    ranked = []
    for model, families in finalists.items():
        series = {period: reconstruct(snapshots(sample, model, zone, "sampled_at", .5), model)
                  for period, sample in periods.items()}
        ranked.append({"model": asdict(model), "families": families, "selection": metrics(series["selection"], model),
                       "validation": metrics(series["validation"], model), "series": series})
    ranked.sort(key=lambda result: (result["selection"]["score"], result["selection"]["mae_pp"],
                                    result["selection"]["complexity"], result["model"]["capacity"]))

    checks = []
    targets = [Model(**ranked[0]["model"]), Model(25, 120), Model(25, 120, reset=True, early=True)]
    for model in dict.fromkeys(targets):
        validation = periods["validation"]
        for timestamp, tolerance, early_cost in (
            ("sampled_at", .5, EARLY_COST), ("poll_slot", .5, EARLY_COST),
            ("sampled_at", 1.5, EARLY_COST), ("sampled_at", .5, EARLY_COST // 2),
            ("sampled_at", .5, EARLY_COST * 2),
        ):
            series = reconstruct(snapshots(validation, model, zone, timestamp, tolerance), model, early_cost)
            checks.append({"model": asdict(model), "timestamp": timestamp, "tolerance_pp": tolerance,
                           "early_person_cost": early_cost / ERROR_COST, "validation": metrics(series, model)})

    return {
        "selection_last_sample_ms": rows[split - 1]["sampled_at"],
        "validation_first_sample_ms": rows[split]["sampled_at"],
        "unique_candidates_screened": len(scores),
        "candidates_refined": len(ranked),
        "delay_aliases": [{"automatic_minutes": 120, "additional_delay_minutes": delay,
                           "effective_duration": 120 + delay} for delay in range(0, 31, 5)],
        "screening": screened, "ranked": ranked, "validation_sensitivity": checks,
        "interpretation": {
            "duration_field": "Effective timer before batch processing; fixed checkout delay and timer duration add.",
            "training_rank": "Selection only. The validation period uses frozen mechanism settings and independently inferred arrivals.",
            "series": "Arrivals and exits are interval totals, not exact event timestamps. Initial occupants are reported separately and later exits beyond the boundary are censored.",
            "rounded": "Positive values round arrivals down by that many minutes. Negative values use nearest rounding.",
            "overnight_floor_until": "If positive, publication is fixed to 5% from local midnight until this hour. Active visits may continue under this display mask.",
            "cost": "One unit for each person outside the measurement bounds at each poll, 0.2 per inferred arrival, 2 per early checkout person, and 0.1 percentage points per active mechanism.",
            "capacity_limit": "Flow allows up to twice the reference capacity so clipping need not imply physical capacity.",
            "search": "Causal screening then exact minimum-cost flow on a stratified, pre-specified shortlist, not an exhaustive Cartesian search.",
        },
    }
