from dataclasses import dataclass
import json

from .plan import DAYS
from .transport import HTTP, SyncError

DATA_SOURCE = "41ec198e-f614-81ac-b748-000b55d149bb"
VERSION = "2026-03-11"
KEY = "Boostcamp-ID"
SOURCE = "Boostcamp-Quelle"
DURATION = "Trainingsdauer (min)"
BASE_TYPES = {
    "Eintrag": "title", "Datum": "date", "Trainingstag": "select", "Übung": "select",
    "Satznummer": "number", "Gewicht (kg)": "number", "Wiederholungen": "number",
    "RIR": "number", "Notiz": "rich_text",
}


@dataclass(frozen=True)
class Page:
    id: str
    key: str
    meta: dict
    properties: dict

    @property
    def signature(self):
        return tuple(self.meta["signature"])


def text_entries(value: str) -> list:
    return [{"text": {"content": value[i:i + 1800]}} for i in range(0, len(value), 1800)]


def plain(items: list) -> str:
    return "".join(item.get("plain_text") or item.get("text", {}).get("content", "") for item in items)


def property_value(prop, kind):
    value = prop[kind]
    if kind in ("title", "rich_text"):
        return plain(value)
    if kind == "select":
        return value["name"] if value else None
    if kind == "date":
        if not value:
            return None
        from datetime import datetime
        start = value["start"]
        return datetime.fromisoformat(start.replace("Z", "+00:00")) if "T" in start else start
    return value


class Notion:
    def __init__(self, token: str, data_source: str = DATA_SOURCE):
        self.http = HTTP("Notion", interval=0.36)
        self.headers = {"Authorization": f"Bearer {token}", "Notion-Version": VERSION}
        self.data_source = data_source
        self.path = f"/data_sources/{data_source}"
        self.options: dict[str, dict] = {}

    def send(self, method, path, body=None, *, retry=True):
        return self.http.send(method, "https://api.notion.com/v1" + path, body,
                              headers=self.headers, retry=retry)

    def schema(self, *, initialize=False) -> bool:
        props = self.send("GET", self.path).get("properties")
        if not isinstance(props, dict):
            raise SyncError("Notion returned no data source schema")
        for name, kind in BASE_TYPES.items():
            if props.get(name, {}).get("type") != kind:
                raise SyncError(f"Notion property {name} must have type {kind}")
        for name, required in (("Trainingstag", DAYS), ("Übung", ())):
            values = {option["name"]: option["id"] for option in props[name]["select"]["options"]}
            if not set(required) <= values.keys():
                raise SyncError(f"Notion property {name} lacks required select options")
            self.options[name] = values
        missing = {}
        for name, kind in ((KEY, "rich_text"), (SOURCE, "rich_text"), (DURATION, "number")):
            if name not in props:
                missing[name] = {kind: {}}
            elif props[name].get("type") != kind:
                raise SyncError(f"Notion property {name} must have type {kind}")
        if missing and initialize:
            self.send("PATCH", self.path, {"properties": missing})
            return self.schema()
        return not any(name in missing for name in (KEY, SOURCE))

    def pages(self) -> dict[str, Page]:
        out: dict[str, Page] = {}
        request = {"page_size": 100, "filter": {"property": KEY, "rich_text": {"is_not_empty": True}}}
        seen = set()
        while True:
            result = self.send("POST", self.path + "/query", request)
            try:
                for entry in result["results"]:
                    if entry.get("in_trash"):
                        continue
                    props = entry["properties"]
                    key = plain(props[KEY]["rich_text"])
                    info = json.loads(plain(props[SOURCE]["rich_text"]))
                    if (not key or key in out or len(info["signature"]) != 4
                            or not info["workout"] or not info["exercise"]):
                        raise ValueError
                    out[key] = Page(entry["id"], key, info, props)
                if not result["has_more"]:
                    return out
                cursor = result["next_cursor"]
                if not cursor or cursor in seen:
                    raise ValueError
            except (ValueError, KeyError, AttributeError, TypeError):
                raise SyncError("Notion returned invalid or duplicate Boostcamp metadata") from None
            seen.add(cursor)
            request["start_cursor"] = cursor

    def properties(self, workout, entry, key: str, info: dict) -> dict:
        return {
            **duration_properties(info),
            "Eintrag": {"title": text_entries(f"{entry.exercise} · Satz {entry.number}")},
            "Datum": {"date": {"start": workout.completed.replace(second=0, microsecond=0).isoformat()}},
            "Trainingstag": {"select": {"name": workout.day} if workout.day else None},
            "Übung": {"select": {"name": entry.exercise}},
            "Satznummer": {"number": entry.number},
            "Gewicht (kg)": {"number": entry.weight},
            "Wiederholungen": {"number": entry.reps},
            "RIR": {"number": entry.rir},
            "Notiz": {"rich_text": text_entries(entry.note[:12000])},
            KEY: {"rich_text": text_entries(key)},
            SOURCE: {"rich_text": text_entries(json.dumps(info, ensure_ascii=False, sort_keys=True))},
        }

    def create(self, props: dict) -> None:
        response = self.send("POST", "/pages", {
            "parent": {"type": "data_source_id", "data_source_id": self.data_source},
            "properties": props,
        }, retry=False)
        if response.get("object") != "page" or not response.get("id"):
            raise SyncError("Notion did not confirm creation")

    def update(self, page: Page, props: dict) -> bool:
        delta = changed_properties(page, props)
        if delta:
            self.send("PATCH", f"/pages/{page.id}", {"properties": delta})
        return bool(delta)


def changed_properties(page: Page, props: dict) -> dict:
    delta = {}
    for name, desired in props.items():
        kind = next(iter(desired))
        current = page.properties.get(name)
        if current is None or property_value(current, kind) != property_value(desired, kind):
            delta[name] = desired
    return delta


def duration_properties(info: dict) -> dict:
    from .boostcamp import duration_seconds
    seconds = duration_seconds(info.get("duration_seconds"))
    if seconds is None:
        return {}
    return {DURATION: {"number": seconds / 60 if info.get("duration_anchor") else None}}
