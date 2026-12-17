#!/usr/bin/python3 -I
"""Root-only release switch. Application code always runs as the systemd service user."""
from contextlib import contextmanager, suppress
import fcntl
import secrets
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import selectors
import stat
import subprocess
import sys
import time

RELEASES = Path("/srv/dacho-releases")
SERVER = Path("/opt/dacho-me")
WEB = Path("/var/www/dacho.me")
SERVICE = "dacho-me.service"
POSTGRES_AUTHORITY = Path("/etc/dacho-me-postgres-authoritative")
MIGRATION_ENV = Path("/etc/dacho-me-migrate.env")
MIGRATION_USER = "dacho-migrate"
PROTOCOL = "4"
# Isolated Python deliberately ignores the script directory; only the
# operator-installed root-owned library is imported by the production helper.
if __name__ == "__main__":
    sys.path.insert(0, "/usr/local/libexec/dacho-release")
import maintenance as maint
RUNTIME_ENV_KEYS = {
    "DATABASE_URL", "PGHOST", "PGPORT", "PGDATABASE", "PGUSER", "PGPASSWORD",
    "PGBINARY", "PGOPTIONS", "PGSSLMODE", "PGSSLNEGOTIATION",
    "PGCLIENT_ENCODING", "PGREPLICATION", "PGAPPNAME",
}


def point(link, target):
    pending = link.with_name(f".{link.name}.switch-{os.getpid()}")
    pending.symlink_to(target, target_is_directory=True)
    try:
        pending.replace(link)
    finally:
        pending.unlink(missing_ok=True)


def switch(link, target):
    if link.is_symlink():
        previous = link.readlink()
        point(link, target)
        return previous, False
    if not link.is_dir():
        raise RuntimeError(f"Expected the existing dacho.me directory at {link}.")
    previous = link.with_name(f".{link.name}.pre-releases")
    if previous.exists() or previous.is_symlink():
        raise RuntimeError(f"Existing release backup at {previous}.")
    link.rename(previous)
    try:
        point(link, target)
    except BaseException:
        previous.rename(link)
        raise
    return previous, True


def restore(link, backup):
    previous, was_directory = backup
    if was_directory:
        link.unlink()
        previous.rename(link)
    else:
        point(link, previous)


def restart(expected_maintenance=False):
    subprocess.run(["/usr/bin/systemctl", "restart", SERVICE], check=True)
    for _ in range(20):
        connection = HTTPConnection("127.0.0.1", 8787, timeout=2)
        try:
            connection.request("GET", "/health", headers={"Host": "dacho.me"})
            response = connection.getresponse()
            if response.status == 200:
                health = json.loads(response.read())
                if health.get("ok") is True and (not expected_maintenance or health.get("maintenance") is True):
                    return
        except (OSError, ValueError):
            pass
        finally:
            connection.close()
        time.sleep(1)
    raise RuntimeError("Health check failed after service restart.")


def assert_migration_setup():
    if not POSTGRES_AUTHORITY.is_file():
        raise RuntimeError("PostgreSQL authority marker is missing; review the production configuration.")
    try:
        info = MIGRATION_ENV.lstat()
    except FileNotFoundError:
        raise RuntimeError("Install the migration deployment helper and configure /etc/dacho-me-migrate.env.") from None
    if not stat.S_ISREG(info.st_mode) or info.st_uid != 0 or info.st_mode & 0o077:
        raise RuntimeError("Migration environment must be a regular, root-owned, private file.")
    subprocess.run(["/usr/bin/id", "-u", MIGRATION_USER], stdout=subprocess.DEVNULL, check=True)


def live_service():
    try:
        result = subprocess.run(
            ["/usr/bin/systemctl", "show", SERVICE, "-p", "MainPID", "-p", "InvocationID"],
            capture_output=True, text=True, timeout=10, check=True,
        )
    except (OSError, subprocess.SubprocessError):
        raise RuntimeError(f"Cannot query {SERVICE}. Check systemctl and the system service manager.") from None
    fields = dict(line.split("=", 1) for line in result.stdout.splitlines() if "=" in line)
    if not fields.get("MainPID", "").isdigit() or int(fields["MainPID"]) < 1:
        raise RuntimeError(f"{SERVICE} has no running main process. Check systemctl status before deploying.")
    return fields


def runtime_environment():
    try:
        service = live_service()
        proc = Path("/proc") / service["MainPID"]
        raw = (proc / "environ").read_bytes()
        ids = dict(line.split(":", 1) for line in (proc / "status").read_text().splitlines()
                   if line.startswith(("Uid:", "Gid:")))
        user, group = (ids[field].split()[1] for field in ("Uid", "Gid"))
        if service != live_service():
            raise RuntimeError(f"{SERVICE} changed during the PostgreSQL preflight. Retry the deployment.")
        values = dict(item.split(b"=", 1) for item in raw.split(b"\0") if b"=" in item)
        env = {key: values[key.encode()].decode() for key in RUNTIME_ENV_KEYS if key.encode() in values}
    except (OSError, UnicodeError, KeyError, IndexError):
        raise RuntimeError(f"Cannot read the live environment of {SERVICE}. Check the service and root /proc access.") from None
    if not env.get("DATABASE_URL", "").strip():
        raise RuntimeError(f"DATABASE_URL is missing in the running {SERVICE}. Check its EnvironmentFiles and drop-ins.")
    if not user.isdecimal() or user == "0" or not group.isdecimal():
        raise RuntimeError(f"{SERVICE} needs a non-root runtime user.")
    return service, user, group, env


def isolated_unit(user, release):
    return [
        "/usr/bin/systemd-run", "--quiet", "--wait", "--pipe", "--collect",
        "--property=User=" + user,
        "--property=UMask=0077",
        "--property=NoNewPrivileges=yes",
        "--property=ProtectSystem=strict",
        "--property=ProtectHome=yes",
        "--property=PrivateTmp=yes",
        "--property=PrivateDevices=yes",
        "--property=CapabilityBoundingSet=",
        "--property=RuntimeMaxSec=600",
        "--working-directory=" + str(release / "server"),
    ]


def valid_target(target):
    return (isinstance(target, dict) and set(target) == {"database", "role", "pid", "keys"}
            and all(isinstance(target[k], str) and target[k] for k in ("database", "role"))
            and type(target["pid"]) is int and 0 < target["pid"] < 2**31
            and isinstance(target["keys"], list) and len(target["keys"]) == 2
            and all(type(key) is int and 0 <= key < 2**31 for key in target["keys"]))


@contextmanager
def verified_target(release, stopped_runtime=None):
    assert_migration_setup()
    script = release / "server/dist/scripts/release-migrations.mjs"
    if not script.is_file():
        raise RuntimeError("Release is missing the production PostgreSQL migration runner.")
    manifest = script.with_name("release-migration-protocol")
    if not manifest.is_file() or manifest.stat().st_size != 2 or manifest.read_text() not in {"3\n", PROTOCOL + "\n"}:
        raise RuntimeError(f"Release requires a different migration helper protocol. Expected protocol {PROTOCOL}.")
    service, user, group, env = stopped_runtime or runtime_environment()
    runtime = isolated_unit(user, release) + [
        "--property=Group=" + group,
        "--property=RestrictAddressFamilies=AF_UNIX AF_INET AF_INET6",
        "--property=IPAddressDeny=any", "--property=IPAddressAllow=localhost",
    ]
    # Send credentials through a private pipe and keep it open while the
    # runtime connection holds its database-scoped verification lock.
    with subprocess.Popen(runtime + ["/usr/local/bin/node", str(script), "--runtime-target-v2"],
                          stdin=subprocess.PIPE, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL) as probe:
        try:
            with selectors.DefaultSelector() as selector:
                selector.register(probe.stdout, selectors.EVENT_READ)
                probe.stdin.write(json.dumps(env).encode() + b"\n")
                probe.stdin.flush()
                if not selector.select(timeout=15):
                    raise RuntimeError("Runtime PostgreSQL probe timed out. Check the service database connection and journal.")
                target = json.loads(probe.stdout.readline(8192))
        except (OSError, ValueError):
            raise RuntimeError("Runtime PostgreSQL probe did not start or returned an incompatible response. "
                               "Check the transient unit journal and install matching release helpers.") from None
        if not valid_target(target):
            reason = target.get("error") if isinstance(target, dict) else None
            messages = {
                "config": "Check the live DATABASE_URL and its PostgreSQL connection options.",
                "transport": "Use a local PostgreSQL socket or loopback TCP in the live DATABASE_URL.",
                "auth": "PostgreSQL rejected the runtime login. Check the live credentials and pg_hba.conf.",
                "connect": "Check the live PostgreSQL listener, socket permissions and connectivity.",
            }
            raise RuntimeError("Runtime PostgreSQL probe failed. " + messages.get(reason, "Check the helper protocol version."))
        if stopped_runtime is None and service != live_service():
            raise RuntimeError(f"{SERVICE} changed during the PostgreSQL preflight. Retry the deployment.")
        yield target, script


def migrate(release, stopped_runtime=None):
    print("Checking PostgreSQL migration history; applying pending migrations before promotion.", flush=True)
    with verified_target(release, stopped_runtime) as (target, script):
        if stopped_runtime is not None:
            maint.verify_target(maint.config(), target)
        result = subprocess.run(isolated_unit(MIGRATION_USER, release) + [
            "--property=EnvironmentFile=" + str(MIGRATION_ENV),
            "--property=RestrictAddressFamilies=AF_UNIX", "--property=PrivateNetwork=yes",
            "--property=StateDirectory=dacho-release-backups", "--property=StateDirectoryMode=0700",
            "--setenv=DACHO_MIGRATION_EXPECTED_TARGET=" + json.dumps(target, separators=(",", ":")),
            "--setenv=DACHO_RELEASE_ALLOW_PENDING=" + ("true" if stopped_runtime is not None else "false"),
            "/usr/local/bin/node", str(script), "--migrate-v2",
        ], stdin=subprocess.DEVNULL)
        if result.returncode:
            raise RuntimeError("PostgreSQL migration preflight or execution failed. See the migration diagnostic above.")



def old_link(path):
    if path.is_symlink():
        return {"symlink": str(path.readlink())}
    if not path.is_dir() or path.with_name("." + path.name + ".pre-releases").exists():
        raise RuntimeError("Existing application release paths need manual review.")
    return {"directory": True}


def restore_saved_link(path, saved, candidate):
    if "symlink" in saved:
        if path.is_symlink() and str(path.readlink()) == saved["symlink"]:
            return
        if not path.is_symlink() or path.readlink() != candidate:
            raise RuntimeError("Unexpected release symlink; recovery stopped.")
        point(path, Path(saved["symlink"]))
        return
    previous = path.with_name("." + path.name + ".pre-releases")
    if path.is_dir() and not path.is_symlink() and not previous.exists():
        return
    if not previous.is_dir() or (path.exists() and
       (not path.is_symlink() or path.readlink() != candidate)):
        raise RuntimeError("Unexpected original release directory; recovery stopped.")
    if path.is_symlink():
        path.unlink()
    previous.rename(path)


def https_get(host, path, expected_status=200):
    response = subprocess.run(
        ["/usr/bin/curl", "--silent", "--show-error", "--max-time", "8",
         "--max-filesize", str(4 * 1024 * 1024), "--write-out", "\n%{http_code}",
         "--resolve", f"{host}:443:127.0.0.1", f"https://{host}{path}"],
        capture_output=True, check=True,
    )
    body, _, status = response.stdout.rpartition(b"\n")
    if status != str(expected_status).encode():
        raise RuntimeError(f"HTTPS probe for {host}{path} expected {expected_status} and got {status.decode('ascii', 'replace')}.")
    return body


def check_release_id(release):
    version = release / "server/dist/scripts/release-migration-protocol"
    marker = release / "server/dist/release-id"
    if not marker.exists() and (not version.is_file() or version.read_text() == "3\n"):
        return None  # Retained releases prepared with the previous helper.
    sha = release.name.split("-")[0]
    asset = release / "web/assets" / f"release-{sha}.txt"
    if not re.fullmatch(r"[a-f0-9]{40}", sha) or any(
        not path.is_file() or path.stat().st_size != 41 or path.read_text() != sha + "\n"
        for path in (marker, asset)
    ):
        raise RuntimeError("Backend and web release identities must match the candidate.")
    return sha


def verify_web(release, maintenance=False):
    sha = check_release_id(release)
    health = json.loads(https_get("dacho.me", "/api/health"))
    if not isinstance(health, dict) or health.get("ok") is not True or (health.get("maintenance") is True) != maintenance:
        raise RuntimeError("HTTPS health returned unexpected readiness or maintenance status.")
    if sha and (health.get("release") != sha
                or https_get("dacho.me", f"/assets/release-{sha}.txt") != (sha + "\n").encode()):
        raise RuntimeError("HTTPS served an unexpected backend or web release identity.")
    https_get("dacho.me", "/manifest.json")
    if not maintenance:
        shell = https_get("dacho.me", "/")
        if b"<html" not in shell.lower():
            raise RuntimeError("Public HTTPS probe did not return an HTML shell.")
        https_get("app.dacho.me", "/api/account/access", expected_status=401)


def finish_maintenance_release(release, state):
    try:
        verify_web(release)
    except (OSError, ValueError, RuntimeError, subprocess.SubprocessError) as error:
        maint.archive_journal(state, "postcheck")
        raise RuntimeError(
            f"Traffic is open after migration. Investigate the failed HTTPS probe before any database reversal: {error}"
        ) from error
    maint.archive_journal(state, "success")


def rollback_maintenance(state):
    if state["phase"] == "committed":
        raise RuntimeError("Traffic may have resumed. Automatic database rollback is forbidden.")
    cfg = maint.config()
    if cfg != state["config"]:
        raise RuntimeError("Release database configuration changed; recovery stopped.")
    maint.mark(maint.MARKER)
    maint.stop(SERVICE)
    maint.restore_database(cfg, state)
    candidate = RELEASES / state["release"]
    restore_saved_link(WEB, state["web"], candidate / "web")
    restore_saved_link(SERVER, state["server"], candidate / "server")
    maint.clear(maint.MARKER)
    maint.clear(maint.BLOCKED)
    try:
        restart()
    except BaseException:
        maint.mark(maint.MARKER)
        maint.stop(SERVICE)
        raise
    maint.phase(state, "rolled_back")
    maint.archive_journal(state, "rollback")
    print("Previous database and application restored; failed candidate retained.", flush=True)


def maintenance_release(release, runtime, cfg, rows, pending):
    original = maint.db_info(cfg, cfg["database"])
    if not original or not original["allow"] or original["template"] or original["limit"] == 0:
        raise RuntimeError("Live database is not eligible for maintenance promotion.")
    maint.require_checkpoint_capacity(cfg, original["size"])
    run = secrets.token_hex(8)
    state = {"id": run, "release": release.name, "config": cfg, "original": original,
             "checkpoint": "dacho_checkpoint_" + run, "failed": "dacho_failed_" + run,
             "dump": str(maint.CONTROL / ("database-" + run + ".dump")), "ledger": rows,
             "server": old_link(SERVER), "web": old_link(WEB), "pending": pending}
    maint.phase(state, "quiescing")
    print("Maintenance release: " + ", ".join(pending), flush=True)
    try:
        maint.mark(maint.MARKER)
        maint.stop(SERVICE)
        maint.checkpoint(cfg, state)
        maint.candidate_database(cfg, state)
        maint.phase(state, "migrating")
        migrate(release, stopped_runtime=runtime)
        if maint.pending(release, maint.ledger(cfg)):
            raise RuntimeError("Candidate still has pending migrations.")
        maint.phase(state, "switching")
        switch(SERVER, release / "server")
        switch(WEB, release / "web")
        maint.clear(maint.BLOCKED)
        restart(expected_maintenance=True)
        verify_web(release, maintenance=True)
        # Persist the irreversible rollback boundary before admitting writes.
        maint.phase(state, "committed")
        maint.clear(maint.MARKER)
        print("Retained disabled checkpoint database: " + state["checkpoint"], flush=True)
        finish_maintenance_release(release, state)
    except BaseException:
        # Trust the durable journal, not a phase that may have failed to fsync.
        recorded = json.loads(maint.JOURNAL.read_text()) if maint.JOURNAL.is_file() else None
        if recorded and recorded["phase"] != "committed" and state["phase"] != "committed":
            rollback_maintenance(recorded)
        raise


def recovery():
    if not maint.JOURNAL.is_file():
        raise RuntimeError("No interrupted maintenance release to recover.")
    state = json.loads(maint.JOURNAL.read_text())
    if state["phase"] == "committed":
        maint.clear(maint.BLOCKED)
        restart(expected_maintenance=maint.MARKER.exists())
        maint.clear(maint.MARKER)
        finish_maintenance_release(RELEASES / state["release"], state)
    else:
        rollback_maintenance(state)


@contextmanager
def release_lock():
    with (maint.CONTROL / "lock").open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        yield


def promote(release):
    check_release_id(release)
    if POSTGRES_AUTHORITY.is_file() and not (release / "server/dist/migrations").is_dir():
        raise RuntimeError("The live database is PostgreSQL. Choose a PostgreSQL-backed release.")
    if POSTGRES_AUTHORITY.is_file():
        maint.ensure_idle()
        cfg = maint.config()
        runtime = runtime_environment()
        with verified_target(release) as (target, _):
            maint.verify_target(cfg, target)
            rows = maint.ledger(cfg)
            pending = maint.pending(release, rows)
        if pending:
            if runtime[0] != live_service():
                raise RuntimeError("Live service changed after release preflight.")
            maintenance_release(release, runtime, cfg, rows, pending)
            print("Live release: " + release.name.split("-")[0])
            return
        migrate(release)
    changed = []
    try:
        changed.append((SERVER, switch(SERVER, release / "server")))
        restart()
        changed.append((WEB, switch(WEB, release / "web")))
        verify_web(release)
    except BaseException:
        for link, backup in reversed(changed):
            try:
                restore(link, backup)
            except OSError as error:
                print(f"Could not restore {link}: {error}", file=sys.stderr)
        if changed:
            with suppress(Exception):
                restart()
        raise
    print(f"Live release: {release.name.split('-')[0]}")


def main():
    args = sys.argv[1:]
    if os.geteuid() == 0 and args in (["--checkpoint-report"], ["--check-checkpoint-headroom"]):
        with release_lock():
            cfg = maint.config()
            database = maint.db_info(cfg, cfg["database"])
            if not database:
                raise RuntimeError("Live database is missing from the configured cluster.")
            if args == ["--check-checkpoint-headroom"]:
                maint.require_checkpoint_capacity(cfg, database["size"])
                return
            free, required = maint.checkpoint_capacity(cfg, database["size"])
            print(json.dumps({"free_bytes": free, "required_bytes": required, "headroom_ok": free >= required,
                              "recovery_active": any(path.exists() for path in (maint.JOURNAL, maint.MARKER, maint.BLOCKED)),
                              "checkpoints": maint.checkpoint_inventory(cfg)}, indent=2))
        return
    if os.geteuid() == 0 and len(args) == 2 and args[0] == "--prune-checkpoint":
        with release_lock():
            maint.prune_checkpoint(maint.config(), args[1])
        return
    if os.geteuid() == 0 and sys.argv[1:] == ["--recover"]:
        with release_lock():
            recovery()
        return
    if len(sys.argv) != 1:
        raise SystemExit("Unexpected release helper arguments.")
    name = sys.stdin.readline(100).strip()
    if os.geteuid() == 0 and name in {"probe-migrations", "probe-migrations " + PROTOCOL}:
        assert_migration_setup()
        maint.config()
        maint.ensure_idle()
        print("PostgreSQL migration deployment helper protocol " + PROTOCOL + " ready.")
        return
    if os.geteuid() != 0 or not re.fullmatch(r"[0-9a-f]{40}-[a-z0-9_]{8}", name):
        raise SystemExit("Expected a valid staged release name.")
    release = RELEASES / name
    for path in (release, release / "server", release / "web"):
        if path.resolve() != path or not path.is_dir():
            raise SystemExit("Release is missing or contains a redirected path.")
    if not (release / "server/dist/server.js").is_file() or not (release / "web/index.html").is_file():
        raise SystemExit("Release files are incomplete.")
    with release_lock():
        promote(release)


if __name__ == "__main__":
    try:
        main()
    except RuntimeError as error:
        raise SystemExit(str(error)) from None
