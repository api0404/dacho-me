#!/usr/bin/python3 -I
"""Restricted SSH entry point. Build the uploaded release without root privileges."""
from contextlib import suppress
import fcntl
from pathlib import Path, PurePosixPath
import os
import re
import shutil
import subprocess
import sys
import tarfile
import tempfile

RELEASES = Path("/srv/dacho-releases")
LOCK = RELEASES / ".deploy.lock"
CACHE = Path("/var/cache/dacho-deploy")
PROMOTE = "/usr/local/sbin/dacho-promote-release"
LIMIT = 128 * 1024 * 1024


def extract_bundle(stream, release):
    size = 0
    count = 0
    with tarfile.open(fileobj=stream, mode="r|gz") as archive:
        for member in archive:
            relative = PurePosixPath(member.name)
            count += 1
            size += member.size
            if (count > 10000 or size > LIMIT or relative.is_absolute()
                    or not relative.parts or relative.parts[0] not in {"server", "web"}
                    or ".." in relative.parts or not (member.isdir() or member.isfile())):
                raise ValueError(f"Unexpected release archive member: {member.name}")
            dest = release / relative
            if member.isdir():
                dest.mkdir(parents=True, exist_ok=True)
            else:
                dest.parent.mkdir(parents=True, exist_ok=True)
                with archive.extractfile(member) as source, dest.open("xb") as target:
                    shutil.copyfileobj(source, target)


def prepare(release):
    server = release / "server"
    worker = server / "dist/worker"
    for required in (server / "dist/server.js", server / "package-lock.json", release / "web/index.html"):
        if not required.is_file():
            raise ValueError(f"Missing release file: {required.relative_to(release)}")
    env = {**os.environ, "npm_config_cache": str(CACHE / "npm"),
           "PIP_CACHE_DIR": str(CACHE / "pip"),
           "PATH": "/usr/local/bin:/usr/bin:/bin"}
    subprocess.run(["/usr/local/bin/npm", "ci", "--omit=dev", "--no-audit", "--no-fund"],
                   cwd=server, env=env, check=True)
    path = worker / ".boostcamp-venv"
    subprocess.run(["python3", "-m", "venv", str(path)], env=env, check=True)
    subprocess.run([str(path / "bin/python"), "-m", "pip", "install", "-r",
                    str(worker / "boostcamp-requirements.txt")], env=env, check=True)


def main():
    command = os.environ.get("SSH_ORIGINAL_COMMAND", "")
    if command == "probe":
        print("dacho-deploy is ready")
        return
    if command in {"probe-migrations", "probe-migrations 4"}:
        subprocess.run(["/usr/bin/sudo", "-n", PROMOTE], input=command + "\n", text=True, check=True)
        return
    match = re.fullmatch(r"deploy ([0-9a-f]{40})", command)
    if not match:
        raise SystemExit("This key can only upload a dacho.me release.")
    os.umask(0o022)
    with LOCK.open("a") as lock:
        fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
        release = Path(tempfile.mkdtemp(prefix=f"{match[1]}-", dir=RELEASES))
        try:
            extract_bundle(sys.stdin.buffer, release)
            prepare(release)
            release.chmod(0o755)
            result = subprocess.run(["/usr/bin/sudo", "-n", PROMOTE], input=release.name + "\n", text=True)
            if result.returncode:
                raise SystemExit("VPS promotion failed. See the promoter diagnostic above.")
        except BaseException:
            # Once promotion begins, keep its candidate available for recovery and inspection.
            if release.stat().st_mode & 0o077 == 0:
                with suppress(OSError):
                    shutil.rmtree(release)
            raise


if __name__ == "__main__":
    main()
