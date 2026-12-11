#!/usr/bin/python3 -I
"""Root-only release switch. Application code always runs as the systemd service user."""
from contextlib import suppress
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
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
RUNTIME_ENV = Path("/etc/dacho-me.env")
RUNTIME_USER = "dacho"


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


def restart():
    subprocess.run(["/usr/bin/systemctl", "restart", SERVICE], check=True)
    for _ in range(20):
        connection = HTTPConnection("127.0.0.1", 8787, timeout=2)
        try:
            connection.request("GET", "/health", headers={"Host": "dacho.me"})
            response = connection.getresponse()
            if response.status == 200 and json.loads(response.read()).get("ok") is True:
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


def isolated_unit(user, env, release):
    return [
        "/usr/bin/systemd-run", "--quiet", "--wait", "--pipe", "--collect",
        "--property=User=" + user,
        "--property=EnvironmentFile=" + str(env),
        "--property=UMask=0077",
        "--property=NoNewPrivileges=yes",
        "--property=ProtectSystem=strict",
        "--property=ProtectHome=yes",
        "--property=PrivateTmp=yes",
        "--property=PrivateDevices=yes",
        "--property=RestrictAddressFamilies=AF_UNIX",
        "--property=CapabilityBoundingSet=",
        "--property=RuntimeMaxSec=600",
        "--working-directory=" + str(release / "server"),
    ]


def migrate(release):
    assert_migration_setup()
    script = release / "server/dist/scripts/release-migrations.mjs"
    if not script.is_file():
        raise RuntimeError("Release is missing the production PostgreSQL migration runner.")
    print("Checking PostgreSQL migration history; applying pending migrations before promotion.", flush=True)
    # The candidate is never executed as root. The root-owned environment is
    # loaded by systemd, not by the deployment SSH account or the app service.
    # Probe using the real service account/environment, not a second copy of
    # its database settings. Only the non-secret target identity crosses units.
    try:
        probe = subprocess.run(
            isolated_unit(RUNTIME_USER, RUNTIME_ENV, release) +
            ["/usr/local/bin/node", str(script), "--runtime-target"],
            stdin=subprocess.DEVNULL, check=True, capture_output=True, text=True,
        )
        target = json.loads(probe.stdout)
        if (set(target) != {"database", "role", "socket", "port"}
                or any(not isinstance(value, str) or not value for value in target.values())):
            raise ValueError("Invalid runtime identity.")
    except (subprocess.CalledProcessError, ValueError, TypeError):
        raise RuntimeError("Could not verify the live runtime PostgreSQL target; migration not attempted.") from None
    subprocess.run(
        isolated_unit(MIGRATION_USER, MIGRATION_ENV, release) + [
            "--property=StateDirectory=dacho-release-backups",
            "--property=StateDirectoryMode=0700",
            "--setenv=DACHO_MIGRATION_EXPECTED_TARGET=" + json.dumps(target, separators=(",", ":")),
            "/usr/local/bin/node", str(script),
        ], stdin=subprocess.DEVNULL, check=True,
    )


def promote(release):
    if POSTGRES_AUTHORITY.is_file() and not (release / "server/dist/migrations").is_dir():
        raise RuntimeError("The live database is PostgreSQL. Choose a PostgreSQL-backed release.")
    if POSTGRES_AUTHORITY.is_file():
        # A migration failure leaves both live symlinks and service untouched.
        migrate(release)
    changed = []
    try:
        changed.append((SERVER, switch(SERVER, release / "server")))
        restart()
        changed.append((WEB, switch(WEB, release / "web")))
        subprocess.run(["/usr/bin/curl", "-fsS", "--max-time", "8",
                        "--resolve", "dacho.me:443:127.0.0.1", "https://dacho.me/"],
                       stdout=subprocess.DEVNULL, check=True)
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
    name = sys.stdin.readline(100).strip()
    if os.geteuid() == 0 and name == "probe-migrations":
        assert_migration_setup()
        print("PostgreSQL migration deployment helper ready.")
        return
    if os.geteuid() != 0 or not re.fullmatch(r"[0-9a-f]{40}-[a-z0-9_]{8}", name):
        raise SystemExit("Expected a valid staged release name.")
    release = RELEASES / name
    for path in (release, release / "server", release / "web"):
        if path.resolve() != path or not path.is_dir():
            raise SystemExit("Release is missing or contains a redirected path.")
    if not (release / "server/dist/server.js").is_file() or not (release / "web/index.html").is_file():
        raise SystemExit("Release files are incomplete.")
    promote(release)


if __name__ == "__main__":
    main()
