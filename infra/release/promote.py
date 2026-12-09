#!/usr/bin/python3 -I
"""Root-only release switch. Application code always runs as the systemd service user."""
from contextlib import suppress
from http.client import HTTPConnection
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import time

RELEASES = Path("/srv/dacho-releases")
SERVER = Path("/opt/dacho-me")
WEB = Path("/var/www/dacho.me")
SERVICE = "dacho-me.service"
POSTGRES_AUTHORITY = Path("/etc/dacho-me-postgres-authoritative")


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


def promote(release):
    if POSTGRES_AUTHORITY.is_file() and not (release / "server/dist/migrations").is_dir():
        raise RuntimeError("The live database is PostgreSQL. Choose a PostgreSQL-backed release.")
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
