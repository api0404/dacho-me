"""Duration-only backfill for existing Notion workout rows."""
from collections import defaultdict
import json

from .boostcamp import duration_seconds
from .notion import SOURCE, changed_properties, duration_properties, text_entries


def backfill_changes(pages, durations):
    groups = defaultdict(list)
    for page in pages.values():
        groups[page.meta.get("workout_id")].append(page)
    changes = []
    matched = 0
    for identity, rows in groups.items():
        seconds = duration_seconds(durations.get(identity)) if identity else None
        if seconds is None:
            continue
        matched += 1
        anchors = [page.key for page in rows if page.meta.get("duration_anchor") is True]
        anchor = anchors[0] if len(anchors) == 1 else min(page.key for page in rows)
        for page in rows:
            info = {**page.meta, "duration_seconds": seconds, "duration_anchor": page.key == anchor}
            props = {SOURCE: {"rich_text": text_entries(json.dumps(info, ensure_ascii=False, sort_keys=True))},
                     **duration_properties(info)}
            delta = changed_properties(page, props)
            if delta:
                changes.append((page, delta))
    return matched, changes
