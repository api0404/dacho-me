"""Opt-in, outbound-only ActivityWatch bridge. No raw titles or URLs are queued."""
import argparse
import ctypes
import getpass
import hashlib
import ipaddress
import json
import math
import os
import pathlib
import random
import re
import sqlite3
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

VERSION = "1.2.1"
ROOT = pathlib.Path(os.environ.get("LOCALAPPDATA", pathlib.Path.home())) / "dacho-me" / "digital-activity"
AW = "http://127.0.0.1:5600/api/0"
INGEST = "https://app.dacho.me/api/digital-activity/ingest"
STATUS = "https://app.dacho.me/api/digital-activity/device-status"
PAIR_START = "https://app.dacho.me/api/digital-activity/pairing/start"
HOUR = 3600000
MAX_EVENTS = 2000
MAX_QUEUE = 64 * 1024 * 1024
APP = re.compile(r"^[\w. +()-]{1,100}$", re.UNICODE)
TOKEN = re.compile(r"^[A-Za-z0-9_-]{43}$")
BROWSERS = {"chrome": "chrome", "edge": "msedge", "msedge": "msedge",
            "firefox": "firefox", "brave": "brave", "opera": "opera"}

class BridgeError(Exception):
    pass

class AlreadyRunning(BridgeError):
    pass

class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None

OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}), NoRedirect())

def request(url, data=None, token=None):
    if not (url.startswith(AW + "/") or url in (INGEST, STATUS, PAIR_START)):
        raise BridgeError("Unexpected destination.")
    if token and url not in (INGEST, STATUS):
        raise BridgeError("Credential destination mismatch.")
    headers = {"Accept": "application/json"}
    if data is not None:
        headers["Content-Type"] = "application/json"
    if token:
        headers["Authorization"] = "Bearer " + token
    body = None if data is None else json.dumps(data, separators=(",", ":"), ensure_ascii=False).encode()
    if body is not None and len(body) > 900000:
        raise BridgeError("Upload batch exceeds limit.")
    req = urllib.request.Request(url, data=body, headers=headers)
    with OPENER.open(req, timeout=20) as response:
        raw = response.read(16 * 1024 * 1024 + 1)
        if len(raw) > 16 * 1024 * 1024:
            raise BridgeError("Source response exceeds limit.")
        return json.loads(raw)

def iso(ms):
    return datetime.fromtimestamp(ms / 1000, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")

def stamp(value):
    dt = datetime.fromisoformat(value.replace("Z", "+00:00"))
    if dt.tzinfo is None:
        raise BridgeError("Source timestamp lacks offset.")
    return round(dt.timestamp() * 1000)

def hour(ms):
    return ms // HOUR * HOUR

def event_bounds(event):
    start = stamp(event["timestamp"])
    duration = event["duration"]
    if isinstance(duration, bool) or not isinstance(duration, (int, float)) or not math.isfinite(duration) or duration < 0:
        raise BridgeError("Invalid source duration.")
    return start, start + round(duration * 1000)

def safe_app(value):
    if not isinstance(value, str):
        raise BridgeError("Invalid application label.")
    value = value.replace("\\", "/").split("/")[-1].strip().lower()
    if not APP.fullmatch(value) or not all(c.isalnum() or c in "_. +()-" for c in value):
        return None
    return value

def safe_domain(value):
    if not isinstance(value, str):
        return None
    try:
        url = urllib.parse.urlsplit(value)
        if url.scheme not in ("http", "https") or url.username or url.password or not url.hostname:
            return None
        name = url.hostname.rstrip(".").encode("idna").decode("ascii").lower()
        try:
            ipaddress.ip_address(name)
            return None
        except ValueError:
            pass
        labels = name.split(".")
        if len(name) > 253 or len(labels) < 2 or labels[-1] in {"local", "localhost", "internal", "lan", "home", "test", "invalid", "example", "onion", "arpa"} or not any(c.isalpha() for c in labels[-1]):
            return None
        if not all(re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", label) for label in labels):
            return None
        return name
    except (UnicodeError, ValueError):
        return None

def sanitize(stream, events, start, end, policy, browser=None):
    clean = {}
    for event in events:
        a, b = event_bounds(event)
        a, b = max(a, start), min(b, end)
        if a >= b:
            continue
        data = event["data"]
        if not isinstance(data, dict):
            raise BridgeError("Unexpected source event.")
        row = {"start": iso(a), "end": iso(b)}
        if stream == "window":
            app = safe_app(data.get("app"))
            if not app or app in policy["blockedApps"] or (policy["allowedApps"] and app not in policy["allowedApps"]):
                continue
            row["app"] = app
        elif stream == "afk":
            if data.get("status") not in ("afk", "not-afk"):
                raise BridgeError("Unknown AFK status.")
            row["status"] = data["status"]
        elif stream == "browser":
            # Missing private-browsing evidence is not permission to send a domain.
            if data.get("incognito") is not False or data.get("private") is True:
                continue
            if browser in policy["blockedApps"] or (policy["allowedApps"] and browser not in policy["allowedApps"]):
                continue
            domain = safe_domain(data.get("url"))
            if not domain or any(domain == x or domain.endswith("." + x) for x in policy["blockedDomains"]):
                continue
            row.update(browserApp=browser, domain=domain)
        else:
            raise BridgeError("Unsupported stream.")
        clean[json.dumps(row, sort_keys=True)] = row
    if len(clean) > MAX_EVENTS:
        raise BridgeError("Partition exceeds event limit; no replacement was queued.")
    return [clean[key] for key in sorted(clean)]

def read_events(bucket, start, end, depth=0):
    query = urllib.parse.urlencode({"start": iso(start), "end": iso(end), "limit": MAX_EVENTS + 1})
    events = request(AW + "/buckets/" + urllib.parse.quote(bucket, safe="") + "/events?" + query)
    if not isinstance(events, list):
        raise BridgeError("Unexpected ActivityWatch event response.")
    if len(events) >= MAX_EVENTS + 1:
        if depth >= 12 or end - start <= 1000:
            raise BridgeError("Cannot establish complete source coverage.")
        mid = (start + end) // 2
        # Both subqueries must succeed; intervals are clipped at their own bounds.
        return read_events(bucket, start, mid, depth + 1) + read_events(bucket, mid, end, depth + 1)
    result = []
    for event in events:
        a, b = event_bounds(event)
        if max(a, start) < min(b, end):
            result.append({"timestamp": iso(max(a, start)), "duration": (min(b, end) - max(a, start)) / 1000,
                           "data": event["data"]})
    return result

def discover():
    buckets = request(AW + "/buckets/")
    if not isinstance(buckets, dict):
        raise BridgeError("Unexpected bucket listing.")
    return buckets

def overlap_probe(bucket):
    # Prove overlap semantics against an existing positive-duration event without
    # changing ActivityWatch or transmitting any source data.
    events = request(AW + "/buckets/" + urllib.parse.quote(bucket, safe="") + "/events?limit=100")
    if not isinstance(events, list):
        raise BridgeError("Unexpected probe response.")
    for event in events:
        a, b = event_bounds(event)
        if b - a < 4000:
            continue
        first, last = a + 1000, a + 2000
        matches = read_events(bucket, first, last)
        if any(event_bounds(e) == (first, last) and e["data"] == event["data"] for e in matches):
            return
        raise BridgeError("Installed ActivityWatch failed overlap probe.")
    raise BridgeError("No suitable source interval yet; collect ActivityWatch history and retry enrollment.")

def dpapi(data, decrypt=False):
    if os.name != "nt":
        raise BridgeError("Enrollment requires Windows user-scoped DPAPI.")
    from ctypes import wintypes
    class Blob(ctypes.Structure):
        _fields_ = [("cbData", wintypes.DWORD), ("pbData", ctypes.POINTER(ctypes.c_ubyte))]
    buf = ctypes.create_string_buffer(data)
    source = Blob(len(data), ctypes.cast(buf, ctypes.POINTER(ctypes.c_ubyte)))
    target = Blob()
    api = ctypes.windll.crypt32
    fn = api.CryptUnprotectData if decrypt else api.CryptProtectData
    fn.argtypes = [ctypes.POINTER(Blob), ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, ctypes.c_void_p, wintypes.DWORD, ctypes.POINTER(Blob)]
    fn.restype = wintypes.BOOL
    local_free = ctypes.windll.kernel32.LocalFree
    local_free.argtypes = [ctypes.c_void_p]
    local_free.restype = ctypes.c_void_p
    if not fn(ctypes.byref(source), None, None, None, None, 1, ctypes.byref(target)):
        raise BridgeError("Windows credential operation failed.")
    try:
        return ctypes.string_at(target.pbData, target.cbData)
    finally:
        local_free(target.pbData)

def database(path=None):
    ROOT.mkdir(parents=True, exist_ok=True)
    db = sqlite3.connect(path or ROOT / "queue.sqlite", timeout=15)
    db.execute("PRAGMA journal_mode=WAL")
    db.executescript("""
      CREATE TABLE IF NOT EXISTS meta(key TEXT PRIMARY KEY,value TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS snapshots(stream TEXT,hour INTEGER,revision INTEGER NOT NULL,
        digest TEXT NOT NULL,payload TEXT NOT NULL,pending INTEGER NOT NULL,
        PRIMARY KEY(stream,hour));
    """)
    return db

def get(db, key, default=None):
    row = db.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
    return json.loads(row[0]) if row else default

def put(db, key, value):
    db.execute("INSERT INTO meta(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value",
               (key, json.dumps(value)))

def queue(db, stream, start, through, intervals):
    content = {"stream": stream, "hourStart": iso(start), "observedThrough": iso(through), "intervals": intervals}
    digest = hashlib.sha256(json.dumps(content, sort_keys=True, ensure_ascii=False).encode()).hexdigest()
    prior = db.execute("SELECT revision,digest FROM snapshots WHERE stream=? AND hour=?", (stream, start)).fetchone()
    if prior and prior[1] == digest:
        return
    revision = prior[0] + 1 if prior else 1
    content["revision"] = revision
    payload = json.dumps(content, separators=(",", ":"), ensure_ascii=False)
    size = db.execute("SELECT coalesce(sum(length(CAST(payload AS BLOB))),0) FROM snapshots WHERE pending=1").fetchone()[0]
    if size + len(payload.encode()) > MAX_QUEUE or len(payload.encode()) > 850000:
        raise BridgeError("Local queue capacity reached; resolve connectivity before continuing.")
    db.execute("""INSERT INTO snapshots VALUES(?,?,?,?,?,1)
      ON CONFLICT(stream,hour) DO UPDATE SET revision=excluded.revision,digest=excluded.digest,payload=excluded.payload,pending=1""",
      (stream, start, revision, digest, payload))

def flush(db, credential, send=request):
    while not get(db, "paused", True) and time.time() >= get(db, "retryNotBefore", 0):
        selected, size = [], 100
        for row in db.execute("SELECT stream,hour,revision,payload FROM snapshots WHERE pending=1 ORDER BY hour DESC,stream LIMIT 24"):
            if size + len(row[3].encode()) > 850000:
                break
            selected.append(row)
            size += len(row[3].encode()) + 1
        if not selected:
            return
        metadata = {"schemaVersion": 1, "agentVersion": VERSION}
        source_version = get(db, "sourceInfo")
        if isinstance(source_version, str) and re.fullmatch(r"[A-Za-z0-9._+ -]{1,80}", source_version):
            metadata["sourceVersion"] = source_version
        result = send(INGEST, {**metadata, "partitions": [json.loads(row[3]) for row in selected]}, credential)
        acks = result.get("results") if isinstance(result, dict) else None
        if not isinstance(acks, list) or len(acks) != len(selected):
            raise BridgeError("Incomplete acknowledgement; retaining queue.")
        for i, ack in enumerate(acks):
            if not isinstance(ack, dict) or ack.get("index") != i or ack.get("status") not in ("accepted", "duplicate", "stale", "rejected"):
                raise BridgeError("Unexpected acknowledgement; retaining queue.")
            if ack["status"] in ("accepted", "duplicate") and ack.get("revision") != selected[i][2]:
                raise BridgeError("Acknowledgement revision mismatch.")
        accepted = any(ack["status"] in ("accepted", "duplicate") for ack in acks)
        rejected = any(ack["status"] == "rejected" for ack in acks)
        with db:
            if accepted:
                put(db, "lastSuccess", iso(round(time.time()*1000)))
                if not rejected:
                    put(db, "diagnostic", None)
            for i, (stream, start, revision, _) in enumerate(selected):
                ack = acks[i]
                if ack["status"] == "stale" or ack.get("code") == "revision_conflict":
                    put(db, "paused", True)
                    put(db, "diagnostic", "Revision conflict; enroll a new device rather than resetting sequence.")
                    return
                if ack["status"] == "rejected":
                    code = ack.get("code")
                    if code not in ("invalid_partition", "deleted_range", "retention_expired"):
                        code = "unknown"
                    put(db, "diagnostic", f"Server rejected a partition ({code}).")
                # Acknowledged payloads are purged, but revision and digest survive.
                db.execute("UPDATE snapshots SET pending=0,payload='' WHERE stream=? AND hour=? AND revision=?", (stream, start, revision))

def config():
    file = ROOT / "config.json"
    if not file.exists():
        raise BridgeError("Enroll first.")
    return json.loads(file.read_text(encoding="utf-8"))

def csv_labels(prompt, domain=False):
    raw = input(prompt).strip()
    values = []
    for item in raw.split(","):
        if not item.strip():
            continue
        clean = safe_domain("https://" + item.strip()) if domain else safe_app(item.strip())
        if not clean:
            raise BridgeError("Invalid filter.")
        values.append(clean)
    return values

def choose(buckets, kind, optional=False):
    candidates = [(key, value) for key, value in buckets.items() if isinstance(value, dict) and value.get("type") == kind]
    print("Source type:", kind)
    for i, (_, value) in enumerate(candidates, 1):
        print(i, "client:", value.get("client", "unknown"), "host:", value.get("hostname", "unknown"))
    answer = input("Select number" + (" (empty to skip)" if optional else "") + ": ").strip()
    if optional and not answer:
        return None
    if not answer.isdecimal() or not 1 <= int(answer) <= len(candidates):
        raise BridgeError("Select an existing source.")
    key, meta = candidates[int(answer)-1]
    if not meta.get("created"):
        raise BridgeError("Source has no creation identity.")
    return {"id": key, "created": meta["created"], "type": kind}

def enroll():
    if (ROOT / "config.json").exists() or (ROOT / "queue.sqlite").exists():
        raise BridgeError("Existing enrollment must be uninstalled and a new server device enrolled; never reset revisions.")
    print("Use only your own Windows account. ActivityWatch keeps its own raw local data.")
    buckets = discover()
    sources = {"window": choose(buckets, "currentwindow"), "afk": choose(buckets, "afkstatus")}
    browser = choose(buckets, "web.tab.current", True)
    if browser:
        app = input("Matching browser executable (chrome, msedge, firefox, brave, opera): ").strip().lower().removesuffix(".exe")
        if app not in BROWSERS:
            raise BridgeError("Unknown browser mapping.")
        browser["browserApp"] = BROWSERS[app]
        sources["browser"] = browser
    policy = {"allowedApps": csv_labels("Allowed app basenames, comma separated (empty = all): "),
              "blockedApps": csv_labels("Blocked app basenames: "),
              "blockedDomains": csv_labels("Blocked domain suffixes: ", True)}
    for source in sources.values():
        overlap_probe(source["id"])
    now = round(time.time()*1000)
    for stream, source in sources.items():
        events = read_events(source["id"], hour(now)-HOUR, hour(now))
        preview = sanitize(stream, events, hour(now)-HOUR, hour(now), policy, source.get("browserApp"))
        print(stream, "sanitized intervals in previous hour:", len(preview))
        for row in preview[:5]:
            print(json.dumps(row, ensure_ascii=False))
    days = input("Initial history days (0–30, 0 = from current hour): ").strip()
    if not days.isdecimal() or not 0 <= int(days) <= 30:
        raise BridgeError("Invalid backfill range.")
    if input("Type UPLOAD to authorize sanitized transfer to your dacho.me account: ") != "UPLOAD":
        raise BridgeError("Enrollment canceled.")
    credential = getpass.getpass("One-time device token from dacho.me: ").strip()
    if not TOKEN.fullmatch(credential):
        raise BridgeError("Invalid device token.")
    remote = request(STATUS, {}, credential)
    if not isinstance(remote.get("id"), str) or ("browser" in sources and remote.get("browserEnabled") is not True):
        raise BridgeError("Device enrollment or browser consent mismatch.")
    info = request(AW + "/info").get("version")
    encrypted = dpapi(credential.encode())
    ROOT.mkdir(parents=True, exist_ok=True)
    # Restrict the directory to the current Windows user using the installer.
    (ROOT / "credential.bin").write_bytes(encrypted)
    (ROOT / "config.json").write_text(json.dumps({"sources": sources, "policy": policy, "version": VERSION, "deviceId": remote["id"]}, indent=2), encoding="utf-8")
    with database() as db:
        initial = hour(now) - int(days)*24*HOUR
        put(db, "initial", initial)
        put(db, "cursor", initial)
        put(db, "paused", False)
        put(db, "reconcileCursor", initial)
        put(db, "sourceInfo", info)
    print("Enrolled. Run sync-now or install the per-user scheduled task.")

def collect(db, cfg):
    buckets = discover()
    for source in cfg["sources"].values():
        meta = buckets.get(source["id"])
        if not meta or meta.get("created") != source["created"] or meta.get("type") != source["type"]:
            raise BridgeError("Source missing or replaced; no replacement queued.")
    version = request(AW + "/info").get("version")
    if version != get(db, "sourceInfo"):
        for source in cfg["sources"].values():
            overlap_probe(source["id"])
        with db:
            put(db, "sourceInfo", version)
    now = round(time.time()*1000)
    current = hour(now)
    initial = get(db, "initial")
    cursor = max(initial, get(db, "cursor", initial), current-365*24*HOUR)
    reconcile = max(initial, current-7*24*HOUR, get(db, "reconcileCursor", initial))
    if reconcile >= current:
        reconcile = max(initial, current-7*24*HOUR)
    targets = sorted(set([current, max(initial, current-HOUR)] +
                         list(range(cursor, min(current+HOUR, cursor+8*HOUR), HOUR)) +
                         list(range(reconcile, min(current, reconcile+4*HOUR), HOUR))))
    for start in targets:
        if get(db, "paused", True):
            return
        through = min(now, start+HOUR)
        if through <= start:
            continue
        for stream, source in cfg["sources"].items():
            events = read_events(source["id"], start, through)
            intervals = sanitize(stream, events, start, through, cfg["policy"], source.get("browserApp"))
            with db:
                queue(db, stream, start, through, intervals)
    with db:
        put(db, "cursor", min(current, cursor+8*HOUR))
        put(db, "reconcileCursor", min(current, reconcile+4*HOUR))
        # Never purge pending payloads silently. Retain revision counters for
        # the full maximum server retention window.
        db.execute("DELETE FROM snapshots WHERE pending=0 AND hour<?", (current-366*24*HOUR,))

def cycle(db):
    if get(db, "paused", True):
        return
    credential = dpapi((ROOT / "credential.bin").read_bytes(), True).decode()
    # Retain transport failures, but continue local collection during an outage.
    # An authorization rejection stops collection until the owner intervenes.
    failure = None
    try:
        flush(db, credential)
    except urllib.error.HTTPError as error:
        if error.code in (401, 403):
            raise
        failure = error
    except (OSError, BridgeError, ValueError) as error:
        failure = error
    collect(db, config())
    if failure:
        raise failure
    flush(db, credential)

def run(once=False):
    config()
    lock = open(ROOT / "run.lock", "a+b")
    try:
        if os.name == "nt":
            import msvcrt
            lock.seek(0)
            try:
                msvcrt.locking(lock.fileno(), msvcrt.LK_NBLCK, 1)
            except OSError:
                raise AlreadyRunning("Bridge is already running.") from None
        else:
            import fcntl
            try:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                raise AlreadyRunning("Bridge is already running.") from None
        db = database()
        delay = 300
        while True:
            try:
                cycle(db)
                delay = 300
            except urllib.error.HTTPError as error:
                if error.code in (401, 403):
                    with db:
                        put(db, "paused", True)
                        put(db, "diagnostic", "Authorization failed. Check device enrollment or local source.")
                else:
                    delay = min(3600, delay * 2)
                    retry = error.headers.get("Retry-After", "")
                    with db:
                        if error.code == 429 and error.url == INGEST:
                            wait = int(retry) if retry.isdecimal() and len(retry) <= 9 else 60
                            put(db, "retryNotBefore", time.time() + max(1, wait))
                        put(db, "diagnostic", "HTTP failure; queue retained.")
            except (OSError, ValueError, KeyError, TypeError, BridgeError):
                with db:
                    put(db, "diagnostic", "Source, network or queue error; previous data retained.")
                delay = min(3600, delay*2)
            if once:
                if get(db, "diagnostic"):
                    raise BridgeError("Sync reported a problem. See status.")
                break
            end = time.monotonic() + delay + random.random()*10
            while time.monotonic() < end:
                if get(db, "syncNow", False):
                    with db:
                        put(db, "syncNow", False)
                    break
                time.sleep(min(5, max(0, end-time.monotonic())))
        db.close()
    finally:
        lock.close()

def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("command", choices=["enroll", "run", "sync-now", "status", "pause", "resume", "purge-pending", "rotate-token"])
    args = parser.parse_args()
    if args.command == "enroll":
        enroll()
        return
    config()
    if args.command == "run":
        run()
        return
    with database() as db:
        if args.command == "status":
            print(json.dumps({"paused": get(db,"paused",True), "lastSuccess": get(db,"lastSuccess"),
                              "pending": db.execute("SELECT count(*) FROM snapshots WHERE pending=1").fetchone()[0],
                              "diagnostic": get(db,"diagnostic")}, indent=2))
        elif args.command in ("pause", "resume"):
            put(db,"paused",args.command=="pause")
            if args.command=="resume":
                put(db,"syncNow",True)
        elif args.command == "rotate-token":
            if not get(db,"paused",True):
                raise BridgeError("Pause before rotating the device token.")
            credential = getpass.getpass("New token for the existing device: ").strip()
            if not TOKEN.fullmatch(credential):
                raise BridgeError("Invalid credential.")
            remote = request(STATUS, {}, credential)
            if remote.get("id") != config().get("deviceId"):
                raise BridgeError("Token belongs to another device; keep existing revision state.")
            tmp = ROOT / "credential.new"
            tmp.write_bytes(dpapi(credential.encode()))
            os.replace(tmp, ROOT / "credential.bin")
            put(db,"diagnostic","Credential rotated; resume explicitly.")
        elif args.command == "purge-pending":
            if not get(db,"paused",True):
                raise BridgeError("Pause before purging pending uploads.")
            if input("Type PURGE to discard queued payloads: ") == "PURGE":
                db.execute("UPDATE snapshots SET pending=0,payload='' WHERE pending=1")
        elif args.command == "sync-now":
            put(db,"syncNow",True)
    if args.command == "sync-now":
        try:
            run(True)
        except AlreadyRunning:
            print("Sync requested from the running bridge.")

if __name__ == "__main__":
    try:
        main()
    except (BridgeError, OSError, ValueError, KeyError, TypeError):
        print("Operation failed. Check configuration, permissions and ActivityWatch status; no raw data logged.", file=sys.stderr)
        sys.exit(1)
