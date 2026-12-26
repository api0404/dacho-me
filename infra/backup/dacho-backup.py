#!/usr/bin/python3 -I
"""Nightly encrypted dacho.me backup. Run as root; see infra/backup/README.md."""
import base64
import datetime as dt
import fcntl
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
import time
import urllib.parse
import urllib.request
from pathlib import Path

PORT, DATABASE, TEST_DATABASE = "5434", "dacho_me", "dacho_restore_test"
DATA = Path("/var/lib/dacho-me")
SHARE = Path("/srv/dacho-backup")
REPO, STATUS = SHARE / "repo", SHARE / "status"
WORK = Path("/var/lib/dacho-me-backup")
CONFIG = Path("/etc/dacho-me-backup")
PASSWORD, KEYS = CONFIG / "password", CONFIG / "authorized_keys"
RELEASE_LOCK = Path("/var/lib/dacho-release-control/lock")
APP_ENV = Path("/etc/dacho-me.env")
KEEP = ["--keep-daily", "14", "--keep-weekly", "8", "--keep-monthly", "12"]
STALE = dt.timedelta(days=3)
DEVICE = re.compile(r"[A-Za-z0-9][A-Za-z0-9-]{0,30}")
KEY = re.compile(r"ssh-ed25519 [A-Za-z0-9+/]{68}")

DUMP = r"""
\set ON_ERROR_STOP on
BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY;
SELECT pg_export_snapshot() AS snapshot \gset
\setenv SNAPSHOT :snapshot
\! pg_dump -p "$PGPORT" --format=custom --compress=0 --snapshot="$SNAPSHOT" --file="$DUMP_FILE" "$PGDATABASE"
\echo dump-exit :SHELL_EXIT_CODE
""" + (COUNTS := r"""
SELECT format('SELECT %L, count(*) FROM %I.%I', schemaname || '.' || tablename, schemaname, tablename)
FROM pg_tables WHERE schemaname NOT IN ('pg_catalog', 'information_schema') ORDER BY 1 \gexec
""") + "COMMIT;\n"


def run(*command, **options):
    return subprocess.run([str(part) for part in command], check=True, **options)


def postgres(*command, env=None, **options):
    clean = {"PATH": "/usr/bin:/bin", "LC_ALL": "C.UTF-8", "HOME": "/var/lib/postgresql", "PGPORT": PORT}
    return run("/usr/sbin/runuser", "-u", "postgres", "--", *command, env=clean | (env or {}), cwd="/", **options)


def psql(sql, database=DATABASE, env=None):
    return postgres("psql", "-XqAt", "-F", "\t", "-f", "-", env={"PGDATABASE": database} | (env or {}),
                    input=sql, text=True, stdout=subprocess.PIPE).stdout


def restic(*command, **options):
    env = {"PATH": "/usr/bin:/bin", "HOME": "/root", "RESTIC_REPOSITORY": str(REPO),
           "RESTIC_PASSWORD_FILE": str(PASSWORD), "RESTIC_CACHE_DIR": str(WORK / "cache")}
    return run("restic", *command, env=env, **options)


def table_counts(output):
    return {name: int(count) for name, count in
            (line.split("\t") for line in output.splitlines() if "\t" in line)}


def digest(path):
    with path.open("rb") as source:
        return hashlib.file_digest(source, "sha256").hexdigest()


def tree(root):
    files = [path for path in root.rglob("*") if path.is_file() and not path.is_symlink()
             and path.relative_to(root).parts[0] != "cache"]
    return {"files": len(files), "bytes": sum(path.stat().st_size for path in files)}


def share_repository():
    run("chgrp", "-R", "dacho-backup", REPO)
    run("chmod", "-R", "u=rwX,g=rX,o=", REPO)


def backup():
    staging, database = WORK / "staging", WORK / "staging/database"
    shutil.rmtree(staging, ignore_errors=True)
    staging.mkdir()
    staging.chmod(0o711)  # Let PostgreSQL reach its own directory despite the umask.
    database.mkdir(mode=0o700)
    shutil.chown(database, "postgres", "postgres")
    try:
        dump = database / "dacho_me.dump"
        # A release renames databases while migrating, so never dump during one.
        with RELEASE_LOCK.open("a") as lock:
            for attempt in range(60):
                try:
                    fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                    break
                except BlockingIOError:
                    time.sleep(10)
            else:
                raise RuntimeError("A release held the lock for ten minutes.")
            output = psql(DUMP, env={"DUMP_FILE": str(dump)})
            release = Path("/opt/dacho-me").resolve().parent.name
        if "dump-exit 0" not in output.splitlines():
            raise RuntimeError("pg_dump failed.")
        with (staging / "roles.sql").open("wb") as target:
            postgres("pg_dumpall", "--globals-only", stdout=target)
        run("pg_restore", "--list", dump, stdout=subprocess.DEVNULL)
        manifest = {"created": dt.datetime.now(dt.timezone.utc).isoformat(), "release": release,
                    "postgresql": psql("SHOW server_version").strip(), "dump_sha256": digest(dump),
                    "tables": table_counts(output), "data": tree(DATA)}
        (staging / "manifest.json").write_text(json.dumps(manifest, indent=2))
        settings = [path for pattern in ("dacho-me*.env", "systemd/system/dacho-*", "nginx/sites-available/*dacho.me.conf")
                    for path in sorted(Path("/etc").glob(pattern))]
        restic("backup", "--quiet", "--host", "dacho-me", "--tag", "nightly", "--group-by", "host,tags",
               "--exclude", DATA / "cache", staging, DATA, *settings)
    finally:
        shutil.rmtree(staging, ignore_errors=True)
    restic("forget", "--quiet", "--tag", "nightly", "--group-by", "host,tags", *KEEP, "--prune")
    restic("check", "--quiet")
    share_repository()
    print("Backup complete.")
    warning = freshness_warning(read_reports(), installed(), dt.datetime.now(dt.timezone.utc))
    if warning:
        send("dacho.me backup: no recent copy on your computers", warning)
        print(warning)


def installed():
    return dt.datetime.fromtimestamp(PASSWORD.stat().st_mtime, dt.timezone.utc)


def read_reports():
    """Devices write these files, so treat them as untrusted: no links, bounded size."""
    reports = {}
    for name in os.listdir(STATUS):
        if not name.endswith(".json") or not DEVICE.fullmatch(name[:-5]):
            continue
        try:
            handle = os.open(STATUS / name, os.O_RDONLY | os.O_NOFOLLOW | os.O_NONBLOCK)
            with os.fdopen(handle, encoding="utf-8-sig") as source:
                copied = dt.datetime.fromisoformat(json.loads(source.read(4096))["snapshot"])
            if copied.tzinfo:
                reports[name[:-5]] = copied
        except (OSError, ValueError, KeyError, TypeError):
            continue
    return reports


def freshness_warning(reports, since, now):
    newest = max([copied for copied in reports.values() if copied <= now], default=None)
    if now - (newest or since) <= STALE:
        return None
    if newest is None:
        return "No computer has fetched a dacho.me backup yet. Every backup is still only on the server."
    return (f"The newest dacho.me backup on any of your computers is from {newest:%d %B %Y}. "
            "Turn one of them on while it is online, and check its dacho-backup\\sync.log if this repeats.")


def verify():
    """Restore the newest backup into a separate database and compare it with its manifest."""
    started = time.monotonic()
    restic("check", "--quiet", "--read-data")
    target = Path(tempfile.mkdtemp(prefix="restore-", dir=WORK))
    try:
        restic("restore", "latest", "--quiet", "--tag", "nightly", "--target", target)
        staging = target / (WORK / "staging").relative_to("/")
        manifest = json.loads((staging / "manifest.json").read_text())
        dump = staging / "database/dacho_me.dump"
        if digest(dump) != manifest["dump_sha256"]:
            raise RuntimeError("The restored database dump differs from its checksum.")
        restored = tree(target / DATA.relative_to("/"))
        if restored != manifest["data"]:
            raise RuntimeError(f"Restored files differ: {restored}, expected {manifest['data']}.")
        if "BETTER_AUTH_SECRET=" not in (target / APP_ENV.relative_to("/")).read_text():
            raise RuntimeError("The restored settings are incomplete.")
        psql(f"DROP DATABASE IF EXISTS {TEST_DATABASE}", "postgres")
        psql(f"CREATE DATABASE {TEST_DATABASE} TEMPLATE template0", "postgres")
        try:
            psql(f"REVOKE CONNECT ON DATABASE {TEST_DATABASE} FROM PUBLIC", "postgres")
            with dump.open("rb") as source:
                postgres("pg_restore", "--exit-on-error", "--dbname", TEST_DATABASE, stdin=source)
            if table_counts(psql(COUNTS, TEST_DATABASE)) != manifest["tables"]:
                raise RuntimeError("Restored row counts differ from the backup.")
        finally:
            psql(f"DROP DATABASE IF EXISTS {TEST_DATABASE}", "postgres")
    finally:
        shutil.rmtree(target)
    share_repository()
    print(f"Restore verified in {time.monotonic() - started:.0f}s: {len(manifest['tables'])} tables, "
          f"{sum(manifest['tables'].values())} rows, {restored['files']} files, backup from {manifest['created']}.")


def send(subject, text):
    env = dict(line.split("=", 1) for line in APP_ENV.read_text().splitlines()
               if "=" in line and not line.startswith("#"))
    env = {name: value.strip().strip("\"'") for name, value in env.items()}
    host = "api.eu.mailgun.net" if env.get("MAILGUN_REGION", "").upper() == "EU" else "api.mailgun.net"
    request = urllib.request.Request(
        f"https://{host}/v3/{urllib.parse.quote(env['MAILGUN_DOMAIN'])}/messages",
        urllib.parse.urlencode({"from": env["MAILGUN_FROM"], "to": env["ADMIN_EMAIL"], "subject": subject,
                                "text": text, "o:require-tls": "yes"}).encode(),
        {"Authorization": "Basic " + base64.b64encode(f"api:{env['MAILGUN_API_KEY']}".encode()).decode()})
    with urllib.request.urlopen(request, timeout=20):
        pass


def add_device(name, key):
    """Register or replace a computer's key and print the server key it should trust."""
    match = KEY.match(key.strip())
    if not DEVICE.fullmatch(name) or not match:
        raise SystemExit("Expected a simple device name and an ssh-ed25519 public key.")
    lines = [line for line in KEYS.read_text().splitlines() if line.split()[-1] != name]
    pending = KEYS.with_suffix(".new")
    pending.write_text("\n".join([*lines, f"restrict {match[0]} {name}"]) + "\n")
    pending.chmod(0o644)
    pending.replace(KEYS)
    print(" ".join(Path("/etc/ssh/ssh_host_ed25519_key.pub").read_text().split()[:2]))


def status():
    restic("snapshots", "--compact", "--tag", "nightly")
    for name, copied in sorted(read_reports().items()):
        print(f"{name}: has the backup from {copied:%Y-%m-%d %H:%M %Z}")


def main(arguments):
    if os.geteuid():
        raise SystemExit("Run with sudo.")
    os.umask(0o077)
    command, *rest = arguments or ["status"]
    if command == "add-device" and len(rest) == 1:
        return add_device(rest[0], sys.stdin.readline(1000).lstrip("\ufeff"))
    if command == "alert" and len(rest) == 1:
        return send("dacho.me backup failed", f"{rest[0]} failed on the server. Your earlier backups are kept.\n\n"
                    f"Details: sudo journalctl -u {rest[0]} -n 50")
    if command == "status" and not rest:
        return status()
    if command not in {"backup", "verify"} or rest:
        raise SystemExit("Usage: dacho-backup [status|backup|verify|add-device NAME|alert UNIT]")
    with (WORK / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX)
        backup() if command == "backup" else verify()


if __name__ == "__main__":
    main(sys.argv[1:])
