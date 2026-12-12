"""Normalize the account's own Boostcamp program, not catalog templates."""
import json
import math


class PlanError(ValueError):
    pass


def require(condition, code):
    if not condition:
        raise PlanError(code)


def array(value, code, limit=500):
    if isinstance(value, str):
        require(len(value) <= 8_000_000, code)
        try:
            value = json.loads(value)
        except (ValueError, RecursionError):
            raise PlanError(code) from None
    require(isinstance(value, list) and len(value) <= limit, code)
    return value


def string(value, code, limit=240):
    require(isinstance(value, str) and 0 < len(value.strip()) <= limit, code)
    return value.strip()


def integer(value, code):
    require(type(value) is int and 0 <= value <= 500, code)
    return value


def number(value):
    require(value is None or (type(value) in (int, float) and math.isfinite(value) and abs(value) <= 1_000_000), "invalid_target")
    return value


def optional_text(value, limit=240):
    require(value is None or (isinstance(value, str) and len(value) <= limit), "invalid_text")
    return value or ""


def prescription(raw):
    require(isinstance(raw, dict), "invalid_set")
    intensity = raw.get("intensity")
    # Boostcamp uses a scalar for a fixed effort and an array for a range.
    if type(intensity) in (int, float):
        intensity = [intensity]
    if intensity is not None:
        require(isinstance(intensity, list) and len(intensity) <= 8, "invalid_intensity")
        intensity = [number(value) for value in intensity]
    return {
        "target": number(raw.get("target")),
        "targetMin": number(raw.get("target_min")),
        "targetMax": number(raw.get("target_max")),
        "targetType": optional_text(raw.get("target_type")),
        "targetUnit": optional_text(raw.get("target_unit")),
        "intensity": intensity or [],
        "intensityUnit": optional_text(raw.get("intensity_unit")),
        "source": optional_text(raw.get("source")),
        "from": optional_text(raw.get("from")),
    }


def exercise(raw):
    require(isinstance(raw, dict), "invalid_exercise")
    sets = array(raw.get("sets"), "invalid_sets", 100)
    require(bool(sets), "empty_sets")
    muscles = array(raw.get("muscles", []), "invalid_muscles", 30)
    alternatives = array(raw.get("alternatives", []), "invalid_alternatives", 100)
    # Only retain explicit alternative identifiers, never arbitrary raw objects.
    alternative_ids = []
    for item in alternatives:
        value = item.get("id") if isinstance(item, dict) else item
        alternative_ids.append(string(value, "invalid_alternative"))
    return {
        "id": string(raw.get("id"), "invalid_exercise_id"),
        "key": optional_text(raw.get("uniq")),
        "name": string(raw.get("name"), "invalid_exercise_name"),
        "type": optional_text(raw.get("type")),
        "muscles": [string(muscle, "invalid_muscle") for muscle in muscles],
        "note": optional_text(raw.get("notes"), 4000),
        "alternatives": alternative_ids,
        "sets": [prescription(item) for item in sets],
    }


def workout(raw):
    require(isinstance(raw, dict), "invalid_workout")
    exercises = array(raw.get("exercises"), "invalid_exercises", 100)
    require(bool(exercises), "empty_workout")
    week = integer(raw.get("week"), "invalid_week")
    day = integer(raw.get("day"), "invalid_day")
    # Own-program templates need not have workout-log IDs. Week/day is
    # already validated as unique within the selected variation.
    return {
        "id": f"week:{week}:day:{day}",
        "week": week,
        "day": day,
        "name": string(raw.get("name"), "invalid_workout_name"),
        "exercises": [exercise(item) for item in exercises],
    }


def signature(exercises):
    # Compare prescriptions and exercise order, not provider instance IDs or notes.
    return [(e["id"], [{k: s[k] for k in ("target", "targetMin", "targetMax",
              "targetType", "targetUnit", "intensity", "intensityUnit")}
             for s in e["sets"]]) for e in exercises]


def normalize_program(pull, home):
    """Return one verified current program and its separately tracked position."""
    require(isinstance(home, dict), "home_unavailable")
    rows = home.get("data")
    require(isinstance(rows, list) and len(rows) <= 100, "home_unavailable")
    active = [r for r in rows if isinstance(r, dict) and r.get("status") == "doing"]
    require(len(active) == 1, "no_unique_active_program")
    current = active[0]
    program_id = string(current.get("program_id"), "missing_program_id")
    enrollment = string(current.get("program_log_id"), "missing_enrollment_id")
    next_workout = current.get("nextWorkout")
    require(isinstance(next_workout, dict), "missing_next_workout")
    week = integer(next_workout.get("week"), "invalid_week")
    day = integer(next_workout.get("day"), "invalid_day")
    next_exercises = [exercise(e) for e in array(next_workout.get("exercises"), "missing_next_exercises", 100)]
    require(bool(next_exercises), "missing_next_exercises")
    try:
        section = pull["data"]["paged"]["user_program"]
        programs = section["updated"]
    except (TypeError, KeyError):
        raise PlanError("own_programs_unavailable") from None
    require(section.get("hasMore") is False and isinstance(programs, list), "incomplete_programs")
    matches = [r for r in programs if isinstance(r, dict) and r.get("id") == program_id]
    require(len(matches) == 1, "active_program_not_in_own_programs")
    own = matches[0]
    variations = array(own.get("variations"), "invalid_variations", 50)
    candidates = []
    for index, variant in enumerate(variations):
        require(isinstance(variant, dict), "invalid_variation")
        raw_workouts = array(variant.get("workouts"), "invalid_workouts", 500)
        if not raw_workouts:
            continue
        workouts = [workout(item) for item in raw_workouts]
        positions = [(w["week"], w["day"]) for w in workouts]
        require(len(set(positions)) == len(positions) and len({w["id"] for w in workouts}) == len(workouts), "duplicate_workout")
        # Validate declared week/day counts if available, without assuming zero/one-based indices.
        weeks = array(variant.get("weeks", own.get("weeks")), "invalid_weeks", 100)
        require(bool(weeks) and all(isinstance(w, dict) and isinstance(w.get("days"), list) for w in weeks), "invalid_week_structure")
        expected = sorted(len(w["days"]) for w in weeks)
        actual = sorted(sum(w["week"] == n for w in workouts) for n in {w["week"] for w in workouts})
        require(actual == expected, "incomplete_workouts")
        next_matches = [w for w in workouts if (w["week"], w["day"]) == (week, day)]
        if len(next_matches) == 1 and signature(next_matches[0]["exercises"]) == signature(next_exercises):
            candidates.append((index, variant, sorted(workouts, key=lambda w: (w["week"], w["day"]))))
    require(len(candidates) == 1, "next_workout_mismatch_or_ambiguous")
    index, variant, workouts = candidates[0]
    return {
        "programId": program_id,
        "enrollmentId": enrollment,
        "week": week,
        "day": day,
        "snapshot": {"title": string(own.get("title"), "missing_title"),
                     "variation": optional_text(variant.get("name")),
                     "variationIndex": index, "workouts": workouts},
    }


def read_program(pull, home):
    try:
        return {"state": "verified", "plan": normalize_program(pull, home)}
    except PlanError as error:
        return {"state": "unavailable", "reason": str(error)}
    except (TypeError, ValueError, KeyError, OverflowError, RecursionError):
        return {"state": "unavailable", "reason": "invalid_program_payload"}
