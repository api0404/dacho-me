from collections import Counter
from datetime import date, datetime, timezone
import hashlib
import json
from dataclasses import replace
import math
import re
from zoneinfo import ZoneInfo

from .models import Workout, WorkingSet
from .boostcamp import duration_seconds
from .plan import ASSISTED, NAMES, PULL_UP, UNILATERAL, normalized
from .transport import SyncError


def digest(*parts) -> str:
    return hashlib.sha256(json.dumps(parts, ensure_ascii=False).encode()).hexdigest()[:32]


def string(value) -> str:
    return value.strip() if isinstance(value, str) else ""


def identity(*values) -> str:
    for value in values:
        if isinstance(value, int) and not isinstance(value, bool):
            return str(value)
        if string(value):
            return string(value)
    return ""


def number(value) -> float | None:
    if isinstance(value, bool) or value is None:
        return None
    try:
        parsed = float(value)
    except (TypeError, ValueError, OverflowError):
        return None
    return parsed if math.isfinite(parsed) else None


POUND_UNITS = {"lb", "lbs", "pound", "pounds"}
WEIGHT_UNITS = POUND_UNITS | {"kg", "kgs"}


def repetition_count(value) -> int | None:
    parsed = number(value)
    if parsed is None or parsed < 0 or not parsed.is_integer():
        return None
    return int(parsed)


def work_set(raw, exercise: str, eid: str, name: str, ordinal: int, settings: dict,
             exercise_note: str) -> tuple[WorkingSet | None, str]:
    if not isinstance(raw, dict):
        raise SyncError("Boostcamp set is not an object")
    flags = (raw.get("isWarmup"), raw.get("is_warmup"), raw.get("skipped"), raw.get("completed"))
    if any(flag is not None and type(flag) is not bool and flag not in (0, 1) for flag in flags):
        raise SyncError("Boostcamp set has unrecognized completion or warm-up flags")
    tag = normalized(string(raw.get("set_type") or raw.get("tag")))
    if flags[0] or flags[1] or tag == "warmup":
        return None, "warmup"
    if flags[2] or flags[3] == 0:
        return None, "skipped_or_incomplete_set"
    if exercise in UNILATERAL and normalized(string(raw.get("side"))) in {"left", "right", "l", "r"}:
        return None, "separate_side_set"

    target = string(raw.get("target_type"))
    seconds = number(raw.get("archived_time"))
    if seconds is not None and seconds <= 0:
        seconds = None
    archived_reps = repetition_count(raw.get("archived_reps")) if target != "time" else None
    archived_weight = number(raw.get("archived_weight"))
    # An all-zero archive without completion evidence can be an unused set slot.
    if archived_reps == 0 and archived_weight in (None, 0) and seconds is None and not flags[3]:
        archived_reps = archived_weight = None
    reps = archived_reps
    if target != "time" and reps is None and not raw.get("amountEmpty") and (flags[3] or raw.get("amountEmpty") == 0):
        entered_reps = repetition_count(raw.get("amount"))
        if entered_reps != 0 or flags[3]:
            reps = entered_reps
    if reps is None and seconds is None and not flags[3]:
        return None, "no_confirmed_set_measurement"
    entered_weight = number(raw.get("value")) if not raw.get("valueEmpty") else None
    entered_unit = normalized(string(raw.get("weight_unit")) or settings.get("weight_unit") or "")
    archived_unit = normalized(
        string(raw.get("archived_weight_unit")) or settings.get("archived_weight_unit") or entered_unit
    )
    # The archive records the completed set. The entry fields can retain the previous set's values.
    weight, unit = archived_weight, archived_unit
    if archived_weight is None or (
        archived_unit not in WEIGHT_UNITS and entered_unit in WEIGHT_UNITS and entered_weight is not None
    ):
        weight, unit = entered_weight, entered_unit
    rir = number(raw.get("archived_rir"))
    if rir is None:
        rir = number(raw.get("rir"))
    if rir is not None and rir < 0:
        rir = None
    rpe = number(raw.get("archived_rpe"))
    did_assist = (
        normalized(name) in {normalized(value) for value in ASSISTED}
        or eid in settings.get("assisted_ids", [])
        or raw.get("assisted") is True
    )
    notes = []
    raw_load = f"{weight:g} {unit or 'unbekannte Einheit'}" if weight is not None else ""
    kg = None
    if weight is not None and unit in WEIGHT_UNITS:
        kg = round(weight * (0.45359237 if unit in POUND_UNITS else 1), 4)
    elif raw_load:
        notes.append(f"Originalangabe {raw_load}")
    if exercise == PULL_UP:
        if did_assist or (kg is not None and kg < 0):
            notes.append(f"Assistiert ({abs(kg):g} kg Unterstützung)" if kg is not None else "Assistiert")
            kg = None
        elif kg is None or kg == 0:
            notes.append("Körpergewicht")
            kg = None
        else:
            notes.append("Zusatzgewicht zum Körpergewicht")
    elif exercise == "Hanging Leg Raise" and (kg is None or kg == 0):
        notes.append("Körpergewicht")
        kg = None
    elif "dumbbell" in normalized(exercise):
        notes.append("Gewicht je Kurzhantel")
    elif "(Barbell)" in exercise or exercise == "Barbell Row":
        notes.append("Langhantel-Gesamtgewicht")
    elif any(token in exercise for token in ("Machine", "Cable", "Curl", "Extension", "Calf Raise", "Pulldown", "Pallof")):
        notes.append("Gerätewert gemäß Boostcamp")
    if exercise in UNILATERAL:
        notes.append("Wiederholungen je Seite")
    if rir is None and rpe is not None and 0 < rpe <= 10:
        notes.append(f"RPE {rpe:g}")
    if seconds is not None:
        notes.append(f"Dauer {seconds:g} s")
    notes.extend(filter(None, (exercise_note, string(raw.get("notes") or raw.get("note")))))
    return WorkingSet(exercise, eid, name, identity(raw.get("id"), raw.get("set_id")),
                      ordinal, kg, reps, rir, "\n".join(notes), seconds), ""


def records(value):
    if not isinstance(value, list) or any(not isinstance(item, dict) for item in value):
        raise SyncError("Boostcamp workout has malformed exercise records")
    for item in value:
        if item.get("type") == "Superset":
            yield from records(item.get("supersets"))
        else:
            yield item


def prepare(history: dict, cutoff: date, zone: ZoneInfo, settings: dict, learned: dict,
            report, existing_options=()) -> list[Workout]:
    options_by_name = {}
    for option in existing_options:
        options_by_name.setdefault(normalized(option), set()).add(option)
    result = []
    for bucket, workouts in history.items():
        # Include the neighboring bucket because history uses the request's current UTC offset.
        if (cutoff - date.fromisoformat(bucket)).days > 1:
            continue
        for raw in workouts:
            stamp = string(raw.get("finished_v2_at") or raw.get("finished_at"))
            status = string(raw.get("status")).casefold()
            if not stamp or raw.get("completed") is False or status in {"in_progress", "unfinished", "cancelled", "canceled"}:
                report("workout_incomplete")
                continue
            try:
                end = datetime.fromisoformat(stamp.replace("Z", "+00:00"))
                if end.utcoffset() is None:
                    if " " not in stamp and "T" not in stamp:
                        raise ValueError
                    end = end.replace(tzinfo=timezone.utc)
            except ValueError:
                report("invalid_completion_time")
                continue
            if end.astimezone(zone).date() < cutoff:
                continue
            if end > datetime.now(timezone.utc):
                report("future_completion_time")
                continue

            title = string(raw.get("title"))
            program = string(raw.get("name"))
            source_id = identity(raw.get("workout_log_id"), raw.get("log_id"), raw.get("id"), raw.get("workout_id"))
            plan_coordinate = (identity(raw.get("user_program_id"), raw.get("program_id")),
                               identity(raw.get("week")), identity(raw.get("day")))
            slot = digest(*plan_coordinate) if all(plan_coordinate) else ""
            if not source_id and not slot:
                report("workout_missing_stable_identity", workout=title)
                continue

            mapped = []
            fully_mapped = True
            for position, exercise in enumerate(records(raw.get("records")), start=1):
                name = string(exercise.get("name"))
                eid = identity(exercise.get("exercise_id"), exercise.get("id"))
                clean_name = " ".join(name.replace(",", " · ").split())[:100]
                equivalent = options_by_name.get(normalized(clean_name), set())
                by_name = NAMES.get(normalized(name))
                configured = settings.get("exercise_ids", {}).get(eid)
                options = learned.get(eid, set())
                existing = next(iter(equivalent)) if len(equivalent) == 1 else clean_name
                option = configured or by_name or existing
                if not configured:
                    if len(options) > 1 or (not options and not by_name and len(equivalent) > 1):
                        fully_mapped = False
                        report("exercise_mapping_conflict", workout=title, date=end.isoformat(),
                               exercise=name, exercise_id=eid)
                        continue
                    if options:
                        option = next(iter(options))
                if not option:
                    fully_mapped = False
                    report("exercise_unmapped", workout=title, date=end.isoformat(),
                           exercise=name, exercise_id=eid)
                    continue
                options_by_name.setdefault(normalized(option), set()).add(option)
                mapped.append((option, eid, name, exercise, position))

            sets = []
            ordinals = Counter()
            for option, eid, name, exercise, position in mapped:
                stack = exercise.get("sets")
                if not isinstance(stack, list):
                    raise SyncError("Boostcamp exercise has no set array")
                for source_position, raw_set in enumerate(stack, 1):
                    entry, reason = work_set(raw_set, option, eid, name, ordinals[option] + 1, settings,
                                             string(exercise.get("notes") or exercise.get("note")))
                    if entry:
                        sets.append(replace(entry, exercise_order=position))
                        ordinals[option] += 1
                    else:
                        if reason not in {"warmup", "skipped_or_incomplete_set"}:
                            fully_mapped = False
                        report(reason, workout=title, date=end.isoformat(), exercise=option,
                               number=source_position)
            key = "id-" + digest(source_id) if source_id else "slot-" + slot
            if sets:
                context = raw.get("_program_log", raw)
                program_id = identity(context.get("user_program_id"), context.get("program_id"))
                enrollment_id = identity(context.get("program_log_id"))
                week, day = context.get("week"), context.get("day")
                program_context = None
                if program_id or enrollment_id:
                    program_context = {"programId": program_id or None, "enrollmentId": enrollment_id or None,
                                       "week": week if type(week) is int and 0 <= week <= 500 else None,
                                       "day": day if type(day) is int and 0 <= day <= 500 else None}
                result.append(Workout(key, source_id, slot, end, None, title, program, tuple(sets), fully_mapped,
                                      duration_seconds(raw.get("duration_seconds")), program_context))

    keys = Counter(workout.key for workout in result)
    slots = Counter(workout.slot for workout in result if workout.slot)
    safe = []
    for workout in result:
        if keys[workout.key] > 1 or (workout.slot and slots[workout.slot] > 1):
            report("workout_identity_collision", workout=workout.title)
        else:
            safe.append(workout)
    return safe
