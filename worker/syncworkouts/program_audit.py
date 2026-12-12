"""Read-only, bounded Boostcamp program contract discovery.

Never retain raw payloads, user identifiers, credentials, names, notes or
workout values. A successful response proves a shape, not active-plan authority.
"""
from datetime import datetime, timezone
import json
import re
import time

from .transport import APIError, SyncError

# Dynamic map keys can contain user identifiers; represent them as a wildcard.
FIELD = re.compile(r"^[A-Za-z_][A-Za-z_0-9]{0,47}$")
IDENTITY = re.compile(r"^[A-Za-z0-9_-]{1,128}$")
STATUS_FIELDS = {"status", "state", "is_active", "active", "is_current", "current",
                 "archived", "is_archived", "completed", "is_completed", "hasMore"}
STATUS_VALUES = {"active", "current", "doing", "done", "completed", "archived",
                 "draft", "published", "started", "not_started", "pending", "paused",
                 "in_progress", "finished", "inactive", "deleted", "scheduled"}

def shape(value, limit=90):
    rows = {}
    visited = 0

    def visit(item, path, depth, field=""):
        nonlocal visited
        if visited >= 2500 or depth > 9:
            return
        visited += 1
        if isinstance(item, dict):
            kind = "object"
        elif isinstance(item, list):
            kind = "array"
        elif item is None:
            kind = "null"
        elif type(item) is bool:
            kind = "boolean"
        elif type(item) in (float, int):
            kind = "number"
        else:
            kind = "string"
        if path not in rows:
            if len(rows) >= limit:
                return
            rows[path] = {"path": path, "types": set(), "counts": set(), "states": set()}
        row = rows[path]
        row["types"].add(kind)
        if isinstance(item, list):
            row["counts"].add(len(item))
            # Inspect both beginning and end; never retain values.
            sample = item[:4] + item[-2:] if len(item) > 6 else item
            for entry in sample:
                visit(entry, path + "[]", depth + 1)
        elif isinstance(item, dict):
            # Schema keys only; dynamic identifiers never leave this function.
            for key, entry in list(item.items())[:80]:
                key = key if FIELD.fullmatch(str(key)) else "*"
                visit(entry, path + "." + key, depth + 1, key)
        elif field in STATUS_FIELDS:
            if type(item) is bool:
                row["states"].add(str(item).lower())
            elif isinstance(item, str) and item.lower() in STATUS_VALUES:
                row["states"].add(item.lower())
    visit(value, "$", 0)
    return [{"path": row["path"], "types": sorted(row["types"]),
             **({"counts": sorted(row["counts"])[:8]} if row["counts"] else {}),
             **({"states": sorted(row["states"])} if row["states"] else {})}
            for row in rows.values()]


def pull_program_sections(payload):
    data = payload.get("data")
    if not isinstance(data, dict):
        return {}
    result = {}
    for key, value in data.items():
        if key in ("paged", "unpaged") and isinstance(value, dict):
            # Include table names even when only their existence is known.
            tables = {}
            for name, section in value.items():
                if not FIELD.fullmatch(str(name)):
                    continue
                lowered = name.lower()
                if "program" in lowered or "routine" in lowered or "template" in lowered:
                    if "log" not in lowered:
                        if name == "user_program" and isinstance(section, dict):
                            # Decode the own-program JSON before recording its schema.
                            # Only the existing bounded shape() output leaves the worker.
                            decoded = []
                            rows = section.get("updated")
                            if isinstance(rows, list):
                                for row in rows[:8]:
                                    if not isinstance(row, dict):
                                        continue
                                    plan = {}
                                    for field in ("weeks", "weekdays", "variations"):
                                        item = row.get(field)
                                        if isinstance(item, str) and len(item) <= 8_000_000:
                                            try:
                                                item = json.loads(item)
                                            except (ValueError, RecursionError):
                                                pass
                                        plan[field] = item
                                    decoded.append(plan)
                            tables[name] = {"decoded": decoded, "hasMore": section.get("hasMore")}
                        else:
                            tables[name] = section
                else:
                    tables[name] = None
            result[key] = tables
        elif FIELD.fullmatch(str(key)):
            result[key] = value if "program" in key.lower() and "log" not in key.lower() else None
    return result


def detail_candidates(enrollments):
    """Only explicit program IDs, never guess that an enrollment ID is a program ID."""
    data = enrollments.get("data")
    rows = data.get("rows") if isinstance(data, dict) else None
    if not isinstance(rows, list):
        return []
    found = {}
    for row in rows[:200]:
        if not isinstance(row, dict):
            continue
        identity = row.get("program_id")
        if not isinstance(identity, str) or not IDENTITY.fullmatch(identity):
            continue
        state = str(row.get("status", "")).lower()
        active = row.get("is_active") is True or row.get("active") is True or state in {"active", "doing", "in_progress", "current"}
        found[identity] = found.get(identity, False) or active
    return sorted(found, key=lambda identity: not found[identity])[:2]


def inspect_program_api(http, identity, offset, pull=None, on_home=None, discovery=True):
    """Only read endpoints. No retry loop for the optional probe."""
    sources = []
    deadline = time.monotonic() + 40
    probe_blocked = False
    def add(source, data):
        if not discovery:
            return
        if not isinstance(data, dict) or data.get("success") is False or data.get("error"):
            sources.append({"source": source, "status": "invalid", "fields": []})
            return
        sources.append({"source": source, "status": "ok", "fields": shape(data)})
    if discovery and pull is not None:
        add("sync_pull_program_tables", pull_program_sections(pull))
    elif discovery:
        sources.append({"source": "sync_pull_program_tables", "status": "not_available", "fields": []})

    headers = {"Authorization": f"FirebaseIdToken:{identity}", "Origin": "https://www.boostcamp.app",
               "Referer": "https://www.boostcamp.app/", "User-Agent": "Mozilla/5.0"}

    def fetch(source, path, body):
        nonlocal probe_blocked
        if probe_blocked or time.monotonic() >= deadline:
            sources.append({"source": source, "status": "not_available", "fields": []})
            return {}
        try:
            result = http.send("POST", "https://newapi.boostcamp.app/api/www/" + path,
                               body, headers=headers, retry=False, timeout=8, max_attempts=1)
            add(source, result)
            return result
        except (APIError, SyncError) as error:
            if isinstance(error, APIError) and error.status == 429:
                probe_blocked = True
            sources.append({"source": source, "status": "unavailable", "fields": []})
            return {}

    home = fetch("home_programs", "home/programs", {"timezone_offset": offset})
    if on_home is not None:
        on_home(home)
    enrolled = fetch("enrolled_programs", "user_programs/list", {}) if discovery else {}
    for index, program_id in enumerate(detail_candidates(enrolled), 1):
        fetch(f"program_details_{index}", "programs/get", {"id": program_id})
    return {"checkedAt": datetime.now(timezone.utc).isoformat(),
            "state": "discovery_only", "sources": sources}
