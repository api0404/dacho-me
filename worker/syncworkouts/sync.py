from collections import Counter, defaultdict

from .models import Workout, WorkingSet
from .boostcamp import duration_seconds
from .normalize import digest
from .notion import Notion, Page, changed_properties
from .transport import APIError, SyncError


def source_identity(exercise_id, set_id):
    return (exercise_id, set_id) if set_id else None


def matches_growing_prefix(entries, pages, by_order, matched, entry_ids) -> bool:
    """Reuse a confirmed prefix when Boostcamp repeats a source ID across sets."""
    if not matched or len(entries) <= len(pages) or set(by_order) != set(range(1, len(pages) + 1)):
        return False
    incoming = {entry.number: entry for entry in entries}
    if set(incoming) != set(range(1, len(entries) + 1)):
        return False
    if any(by_order.get(number) != page for number, page in matched.items()):
        return False
    for number, page in by_order.items():
        entry = incoming[number]
        if (not entry.exercise_id or page.meta.get("exercise_id") != entry.exercise_id
                or (page.meta.get("exercise_order") is not None
                    and page.meta["exercise_order"] != entry.exercise_order)):
            return False
        if number not in matched and (
            not entry.set_id or page.meta.get("set_id") != entry.set_id
            or entry_ids[source_identity(entry.exercise_id, entry.set_id)] < 2
        ):
            return False
    return True


def match_sets(entries: list[WorkingSet], pages: list[Page]) -> tuple[dict[int, Page], bool]:
    # Measurements can repeat across positions when an importer corrects stale values.
    # If the complete layout still agrees, keep each page attached to its original set.
    by_order = {page.meta.get("order"): page for page in pages}
    if (len(entries) == len(pages) == len(by_order) == len({entry.number for entry in entries})
            and all(
                entry.exercise_id and (page := by_order.get(entry.number)) is not None
                and page.meta.get("exercise_id") == entry.exercise_id
                and (page.meta.get("set_id") or "") == entry.set_id
                for entry in entries
            )):
        return {entry.number: by_order[entry.number] for entry in entries}, False

    remaining = {page.key: page for page in pages}
    matched: dict[int, Page] = {}
    def source_entry(entry):
        return source_identity(entry.exercise_id, entry.set_id)

    def source_page(page):
        return source_identity(page.meta.get("exercise_id", ""), page.meta.get("set_id"))

    entry_ids = Counter(source_entry(entry) for entry in entries)
    page_ids = Counter(source_page(page) for page in pages)
    for field, incoming, persisted in (
        ("id", lambda entry: source_entry(entry) if entry_ids[source_entry(entry)] == 1 else None,
         lambda page: source_page(page) if page_ids[source_page(page)] == 1 else None),
        ("values", lambda entry: entry.signature, lambda page: page.signature),
        ("slot", lambda entry: (entry.exercise_id, entry.number)
         if not entry.set_id or entry_ids[source_entry(entry)] > 1 else None,
         lambda page: (page.meta.get("exercise_id", ""), page.meta.get("order"))
         if not page.meta.get("set_id") or page_ids[source_page(page)] > 1 else None),
    ):
        unmatched = [entry for entry in entries if entry.number not in matched]
        counts = Counter(incoming(entry) for entry in unmatched)
        old = defaultdict(list)
        for page in remaining.values():
            old[persisted(page)].append(page)
        for entry in unmatched:
            value = incoming(entry)
            if value and counts[value] == 1 and len(old[value]) == 1:
                found = old[value][0]
                matched[entry.number] = found
                del remaining[found.key]
        # An ID-less row whose measurement now matches a different slot should
        # not be guessed from slot if the old and new list sizes differ.
        if field == "values" and len(entries) != len(pages):
            if remaining and matches_growing_prefix(entries, pages, by_order, matched, entry_ids):
                return by_order, False
            break
    return matched, bool(remaining)


def reconcile(workouts: list[Workout], pages: dict[str, Page], notion: Notion, state,
              *, dry: bool, report, in_scope) -> dict:
    counts = Counter(create=0, update=0, unchanged=0)
    by_workout = defaultdict(list)
    by_slot = defaultdict(list)
    for page in pages.values():
        by_workout[page.meta["workout"]].append(page)
        if page.meta.get("slot"):
            by_slot[page.meta["slot"]].append(page)

    for key in state.pending():
        if key in pages:
            if not dry:
                state.confirm((key,))
                state.clear(key)
        else:
            report("unconfirmed_notion_create", key=key)
            raise SyncError(f"Notion create outcome unknown for {key}. See README recovery instructions.")
    if state.known() - pages.keys():
        raise SyncError("Previously confirmed Notion rows are missing. Check visibility or restore their sync keys.")

    seen = set()
    recent = []
    created_sessions = set()
    changed_sessions = set()
    for workout in workouts:
        old = by_workout.get(workout.key) or by_slot.get(workout.slot, [])
        if old and (len({page.meta["workout"] for page in old}) != 1 or any(
            workout.source_id and page.meta.get("workout_id") not in ("", workout.source_id)
            for page in old
        )):
            report("workout_identity_conflict", workout=workout.title, date=workout.completed.isoformat())
            seen.update(page.key for page in old)
            continue
        anchor = old[0].meta["workout"] if old else workout.key
        stored_workout_id = next((page.meta["workout_id"] for page in old if page.meta.get("workout_id")), "")
        session_id = "workout:" + (workout.source_id or stored_workout_id or anchor)
        duration_anchors = [page.key for page in old if page.meta.get("duration_anchor") is True]
        duration_anchor_key = (duration_anchors[0] if len(duration_anchors) == 1
                               else min((page.key for page in old), default=None))
        groups = defaultdict(list)
        for entry in workout.sets:
            groups[entry.exercise].append(entry)
        verified = workout.fully_mapped and all(page.meta["exercise"] in groups for page in old)
        for exercise, entries in groups.items():
            previous = [page for page in old if page.meta["exercise"] == exercise]
            ids = {entry.exercise_id for entry in entries if entry.exercise_id}
            if any(page.meta.get("exercise_id") in ids and page.meta["exercise"] != exercise for page in old):
                verified = False
                report("exercise_identity_conflict", workout=workout.title, date=workout.completed.isoformat(),
                       exercise=exercise)
                seen.update(page.key for page in previous)
                continue
            set_ids = Counter((entry.exercise_id, entry.set_id) for entry in entries if entry.set_id)
            matches, unmatched_old = match_sets(entries, previous)
            if unmatched_old:
                verified = False
            for entry in entries:
                page = matches.get(entry.number)
                if page is None and unmatched_old:
                    report("set_identity_unresolved", workout=workout.title, date=workout.completed.isoformat(),
                           exercise=exercise, number=entry.number)
                    continue
                unique_id = set_ids[source_identity(entry.exercise_id, entry.set_id)] == 1
                key_part = entry.set_id if unique_id else entry.number
                key = page.key if page else digest(anchor, entry.exercise, entry.exercise_id, key_part)
                if key in seen or (page is None and key in pages):
                    raise SyncError("Boostcamp set identity collides with an existing row")
                seen.add(key)
                info = {
                    "workout": anchor, "workout_id": workout.source_id or (page.meta.get("workout_id", "") if page else ""),
                    "slot": workout.slot or (page.meta.get("slot", "") if page else ""),
                    "completed_at": workout.completed.isoformat(),
                    "title": workout.title, "program": workout.program,
                    "exercise": entry.exercise, "exercise_id": entry.exercise_id,
                    "source_name": entry.source_name, "set_id": entry.set_id,
                    "order": entry.number, "signature": entry.signature,
                }
                if entry.exercise_order is not None:
                    info["exercise_order"] = entry.exercise_order
                seconds = workout.duration_seconds
                if seconds is None and page:
                    seconds = duration_seconds(page.meta.get("duration_seconds"))
                if seconds is not None:
                    info["duration_seconds"] = seconds
                    info["duration_anchor"] = (key == duration_anchor_key if duration_anchor_key
                                               else entry is workout.sets[0])
                props = notion.properties(workout, entry, key, info)
                if page:
                    changed = bool(changed_properties(page, props)) if dry else notion.update(page, props)
                    action = "update" if changed else "unchanged"
                else:
                    action = "create"
                    if not dry:
                        state.mark(key)
                        try:
                            notion.create(props)
                        except APIError as error:
                            # 4xx other than a timeout means the write was rejected.
                            if error.status in {400, 401, 403, 404, 405, 413, 415, 422, 429}:
                                state.clear(key)
                            raise
                counts[action] += 1
                if not dry and action != "unchanged":
                    if not old:
                        created_sessions.add(session_id)
                    else:
                        changed_sessions.add(session_id)
                if dry:
                    report("preview", action=action, day=workout.day, workout=workout.title,
                           exercise=entry.exercise, exercise_id=entry.exercise_id, number=entry.number,
                           kg=entry.weight, reps=entry.reps, rir=entry.rir, note=entry.note)
        if not dry and verified and workout.sets:
            recent.append((workout.completed, session_id, {
                "id": anchor,
                "title": (workout.title or workout.day or workout.program or "Workout")[:160],
                "startedAt": workout.completed.isoformat(),
                "sets": len(workout.sets),
            }))
    retained = sorted((pages[key] for key in pages.keys() - seen if in_scope(pages[key])),
                      key=lambda page: (page.meta.get("completed_at", ""), page.key), reverse=True)
    counts["retained_without_match"] = len(retained)
    for page in retained:
        report("retained_without_match", workout=page.meta.get("title"), date=page.meta.get("completed_at"),
               exercise=page.meta.get("exercise"), number=page.meta.get("order"), page=page.id)
    if not dry:
        state.confirm(pages)
    ordered_recent = sorted(recent, key=lambda entry: entry[0], reverse=True)
    workouts = [item for _, _, item in ordered_recent[:5]]
    return {**counts, "latest_workout_finished_at": workouts[0]["startedAt"] if workouts else None,
            "recent_workouts": workouts, "latest_verified_session_id": ordered_recent[0][1] if ordered_recent else None,
            "created_session_ids": sorted(created_sessions),
            "changed_session_ids": sorted(changed_sessions)}
