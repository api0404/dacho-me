"""Root-installed maintenance operations. Never import code from a staged release."""
from hashlib import sha256
from pathlib import Path
import json
import os
import re
import secrets
import shutil
import stat
import subprocess
import time

CONTROL = Path("/var/lib/dacho-release-control")
CONFIG = Path("/etc/dacho-me-release-db.json")
MARKER = CONTROL / "maintenance"
BLOCKED = CONTROL / "blocked"
JOURNAL = CONTROL / "active.json"
CHECKPOINT_MAX_AGE = 30 * 24 * 60 * 60
CHECKPOINT_MIN_SUCCESS = 2
DISK_RESERVE = 1024 * 1024 * 1024


def config():
    info = CONFIG.lstat()
    if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o077:
        raise RuntimeError("Release database configuration must be root-owned and private.")
    value = json.loads(CONFIG.read_text())
    if (set(value) != {"database", "port"} or
        not isinstance(value["database"], str) or
        not re.fullmatch(r"dacho_[a-z0-9_]{1,48}", value["database"]) or
        type(value["port"]) is not int or not 1 <= value["port"] <= 65535):
        raise RuntimeError("Invalid release database configuration.")
    return value


def ident(value):
    if not re.fullmatch(r"[a-z_][a-z0-9_]{0,62}", value):
        raise RuntimeError("Invalid database identifier.")
    return '"' + value + '"'


def command(cfg, tool, database):
    return ["/usr/sbin/runuser", "-u", "postgres", "--", "/usr/bin/" + tool,
            "--host=/var/run/postgresql", "--port=" + str(cfg["port"]),
            "--username=postgres", "--no-password", "--dbname=" + database]


ENV = {"PATH": "/usr/bin:/bin", "LC_ALL": "C", "HOME": "/var/lib/postgresql"}


def sql(cfg, query, database="postgres"):
    result = subprocess.run(command(cfg, "psql", database) +
                            ["-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-c", query],
                            env=ENV, stdin=subprocess.DEVNULL, capture_output=True,
                            text=True, timeout=30)
    if result.returncode:
        raise RuntimeError("Local PostgreSQL administrative operation failed.")
    return result.stdout.strip()


def verify_target(cfg, target):
    name = cfg["database"]
    ident(name)
    if name != target["database"]:
        raise RuntimeError("Configured database differs from live database.")
    pid, (first, second) = target["pid"], target["keys"]
    if sql(cfg, f"""
        SELECT EXISTS(SELECT 1 FROM pg_locks WHERE locktype='advisory'
          AND granted AND mode='ExclusiveLock'
          AND database=(SELECT oid FROM pg_database WHERE datname='{name}')
          AND pid={pid} AND classid={first}::oid AND objid={second}::oid AND objsubid=2)
    """) != "t":
        raise RuntimeError("Local administrator does not see the verified runtime witness.")


def db_info(cfg, name):
    ident(name)
    raw = sql(cfg, f"""
        SELECT json_build_object('oid',oid::text,'limit',datconnlimit,
          'allow',datallowconn,'template',datistemplate,'size',pg_database_size(oid))
        FROM pg_database WHERE datname='{name}'
    """)
    return json.loads(raw) if raw else None


def ledger(cfg):
    value = json.loads(sql(cfg, """
        SELECT coalesce(json_agg(json_build_object('name',name,'checksum',checksum)
          ORDER BY version),'[]'::json)::text FROM identity.schema_migrations
    """, cfg["database"]))
    if not value:
        raise RuntimeError("Production migration ledger is empty.")
    return value


def pending(release, rows):
    files = sorted((release / "server/dist/migrations").glob("*.sql"))
    if not files or len(rows) > len(files):
        raise RuntimeError("Candidate migration history is incomplete.")
    seen = set()
    for i, file in enumerate(files):
        if (not re.fullmatch(r"[0-9]{4}-[a-z0-9-]+\.sql", file.name)
            or file.name[:4] in seen or file.is_symlink() or not file.is_file()):
            raise RuntimeError("Invalid packaged migration file.")
        seen.add(file.name[:4])
        if i < len(rows) and rows[i] != {"name": file.name, "checksum": sha256(file.read_bytes()).hexdigest()}:
            raise RuntimeError("Candidate migration history differs from production.")
    return [file.name for file in files[len(rows):]]


def no_clients(cfg, name):
    ident(name)
    if sql(cfg, f"SELECT count(*) FROM pg_stat_activity WHERE datname='{name}'") != "0":
        raise RuntimeError("Independent database clients remain connected.")


def sync_dir():
    fd = os.open(CONTROL, os.O_RDONLY | os.O_DIRECTORY)
    try:
        os.fsync(fd)
    finally:
        os.close(fd)


def mark(path):
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_NOFOLLOW, 0o644)
    os.close(fd)
    sync_dir()


def clear(path):
    path.unlink(missing_ok=True)
    sync_dir()


def phase(state, value):
    state["phase"] = value
    temp = CONTROL / (".journal-" + secrets.token_hex(8))
    fd = os.open(temp, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    try:
        with os.fdopen(fd, "w") as out:
            json.dump(state, out)
            out.flush()
            os.fsync(out.fileno())
        os.replace(temp, JOURNAL)
        sync_dir()
    finally:
        temp.unlink(missing_ok=True)


def ensure_idle():
    if any(path.exists() for path in (MARKER, BLOCKED, JOURNAL)):
        raise RuntimeError("An interrupted maintenance release needs root recovery.")


def stop(service):
    mark(BLOCKED)
    subprocess.run(["/usr/bin/systemctl", "stop", service], check=True, timeout=900)
    result = subprocess.run(["/usr/bin/systemctl", "show", service, "-p", "MainPID", "--value"],
                            check=True, capture_output=True, text=True, timeout=10)
    if result.stdout.strip() != "0":
        raise RuntimeError("Service did not stop.")


def digest(source):
    h = sha256()
    for block in iter(lambda: source.read(1024 * 1024), b""):
        h.update(block)
    return h.hexdigest()


def checkpoint_capacity(cfg, database_size):
    data = Path(sql(cfg, "SHOW data_directory"))
    if sql(cfg, "SELECT count(*) FROM pg_tablespace WHERE spcname NOT IN ('pg_default','pg_global')") != "0":
        raise RuntimeError("Custom PostgreSQL tablespaces require a reviewed maintenance plan.")
    free = min(shutil.disk_usage(CONTROL).free, shutil.disk_usage(data).free)
    return free, database_size * 2 + DISK_RESERVE


def require_checkpoint_capacity(cfg, database_size):
    free, required = checkpoint_capacity(cfg, database_size)
    if free < required:
        raise RuntimeError(f"Checkpoint headroom too low ({free} available, {required} required bytes). Run --checkpoint-report.")


def checkpoint(cfg, state):
    name = cfg["database"]
    require_checkpoint_capacity(cfg, state["original"]["size"])
    # The zero limit excludes new non-superuser connections during archive creation.
    sql(cfg, f"ALTER DATABASE {ident(name)} CONNECTION LIMIT 0")
    no_clients(cfg, name)
    path = Path(state["dump"])
    fd = os.open(path, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, "wb") as out:
        subprocess.run(command(cfg, "pg_dump", name) + ["--format=custom", "--create"],
                       env=ENV, stdout=out, stderr=subprocess.DEVNULL, check=True, timeout=600)
        out.flush()
        os.fsync(out.fileno())
    if not path.stat().st_size:
        raise RuntimeError("Empty database archive.")
    with path.open("rb") as source:
        subprocess.run(["/usr/bin/pg_restore", "--list"], stdin=source, env=ENV,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True, timeout=60)
    with path.open("rb") as source:
        state["hash"] = digest(source)
    phase(state, "checkpoint")


def candidate_database(cfg, state):
    name, old = cfg["database"], state["checkpoint"]
    if db_info(cfg, old) or db_info(cfg, name)["oid"] != state["original"]["oid"]:
        raise RuntimeError("Unexpected checkpoint database identity.")
    no_clients(cfg, name)
    phase(state, "swapping_database")
    sql(cfg, f"ALTER DATABASE {ident(name)} ALLOW_CONNECTIONS false;"
             f"ALTER DATABASE {ident(name)} RENAME TO {ident(old)}")
    phase(state, "restoring_candidate")
    with Path(state["dump"]).open("rb") as source:
        if digest(source) != state["hash"]:
            raise RuntimeError("Database archive checksum mismatch.")
        source.seek(0)
        # Full archive restores ownership, ACLs and database-specific settings.
        # It is captured from the verified live database, not the uploaded package.
        subprocess.run(command(cfg, "pg_restore", "postgres") + ["--create", "--exit-on-error"],
                       stdin=source, env=ENV, stdout=subprocess.DEVNULL,
                       stderr=subprocess.DEVNULL, check=True, timeout=900)
    restored = db_info(cfg, name)
    if not restored or restored["oid"] == state["original"]["oid"] or ledger(cfg) != state["ledger"]:
        raise RuntimeError("Restored candidate database failed identity/history verification.")
    sql(cfg, f"ALTER DATABASE {ident(name)} CONNECTION LIMIT {state['original']['limit']}")
    state["candidate_oid"] = restored["oid"]
    phase(state, "candidate_ready")


def restore_database(cfg, state):
    if state["phase"] == "committed":
        raise RuntimeError("Automatic database rollback after traffic release is forbidden.")
    name, old, failed = cfg["database"], state["checkpoint"], state["failed"]
    original = state["original"]
    live, retained = db_info(cfg, name), db_info(cfg, old)
    if retained:
        if retained["oid"] != original["oid"]:
            raise RuntimeError("Checkpoint database identity mismatch.")
        if live:
            if live["oid"] == original["oid"] or db_info(cfg, failed):
                raise RuntimeError("Ambiguous recovery database identities.")
            no_clients(cfg, name)
            sql(cfg, f"ALTER DATABASE {ident(name)} ALLOW_CONNECTIONS false;"
                     f"ALTER DATABASE {ident(name)} RENAME TO {ident(failed)}")
        sql(cfg, f"ALTER DATABASE {ident(old)} RENAME TO {ident(name)};"
                 f"ALTER DATABASE {ident(name)} CONNECTION LIMIT {original['limit']};"
                 f"ALTER DATABASE {ident(name)} ALLOW_CONNECTIONS true")
    elif live and live["oid"] == original["oid"]:
        # Failure before rename, or interruption after restoring the old name.
        sql(cfg, f"ALTER DATABASE {ident(name)} CONNECTION LIMIT {original['limit']};"
                 f"ALTER DATABASE {ident(name)} ALLOW_CONNECTIONS true")
    else:
        raise RuntimeError("Original database not found. Preserve both databases for recovery.")
    if ledger(cfg) != state["ledger"]:
        raise RuntimeError("Recovered original migration ledger differs from checkpoint.")


def archive_journal(state, prefix):
    os.replace(JOURNAL, CONTROL / (prefix + "-" + state["id"] + ".json"))
    sync_dir()


def checkpoint_inventory(cfg, now=None):
    """Report only retained sets identified by completed journals for this cluster."""
    now = time.time() if now is None else now
    entries = []
    for journal in CONTROL.glob("*.json"):
        match = re.fullmatch(r"(success|rollback|postcheck)-([a-f0-9]{16})\.json", journal.name)
        if not match:
            continue
        outcome, run = match.groups()
        info = journal.lstat()
        if not stat.S_ISREG(info.st_mode):
            raise RuntimeError("Unexpected checkpoint journal type.")
        state = json.loads(journal.read_text())
        phase_name = "rolled_back" if outcome == "rollback" else "committed"
        if state.get("id") != run or state.get("phase") != phase_name or state.get("config") != cfg:
            continue
        database = ("dacho_failed_" if outcome == "rollback" else "dacho_checkpoint_") + run
        expected_oid = state.get("candidate_oid") if outcome == "rollback" else state["original"]["oid"]
        recorded_name = state["failed" if outcome == "rollback" else "checkpoint"]
        dump = CONTROL / ("database-" + run + ".dump")
        if database != recorded_name or database == cfg["database"] or str(dump) != state.get("dump"):
            raise RuntimeError("Unexpected checkpoint artifact identity.")
        try:
            dump_info = dump.lstat()
        except FileNotFoundError:
            dump_info = None
        current = db_info(cfg, database)
        verified = not current or bool(expected_oid and current["oid"] == expected_oid
                                       and not current["allow"] and not current["template"])
        verified = verified and (not dump_info or stat.S_ISREG(dump_info.st_mode))
        entries.append({
            "id": run, "outcome": outcome, "database": database if current else None,
            "database_bytes": current["size"] if current else 0,
            "dump_bytes": dump_info.st_size if dump_info else 0,
            "dump_present": dump_info is not None, "verified": verified,
            "created": info.st_mtime, "eligible": False,
        })

    entries.sort(key=lambda row: (row["created"], row["id"]), reverse=True)
    successes = [row for row in entries if row["outcome"] == "success" and row["verified"]
                 and row["database"] and row["dump_bytes"]]
    if len(successes) >= CHECKPOINT_MIN_SUCCESS:
        protected = {row["id"] for row in successes[:CHECKPOINT_MIN_SUCCESS]}
        for row in entries:
            row["eligible"] = bool(row["verified"] and row["id"] not in protected
                                   and now - row["created"] >= CHECKPOINT_MAX_AGE
                                   and (row["database"] or row["dump_present"]))
    return entries


def prune_checkpoint(cfg, run):
    ensure_idle()
    row = next((row for row in checkpoint_inventory(cfg) if row["id"] == run and row["eligible"]), None)
    if not row:
        raise RuntimeError("Checkpoint is protected, unverified, or inside retention.")
    if row["database"]:
        no_clients(cfg, row["database"])
        sql(cfg, f"DROP DATABASE {ident(row['database'])}")
    (CONTROL / ("database-" + run + ".dump")).unlink(missing_ok=True)
    sync_dir()
