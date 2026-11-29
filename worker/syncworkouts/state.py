from contextlib import contextmanager
from pathlib import Path
import json
import os
import sqlite3
import stat
import tempfile

from .transport import SyncError


@contextmanager
def locked(directory: Path):
    directory.mkdir(mode=0o700, parents=True, exist_ok=True)
    if os.name == "posix" and (directory.stat().st_uid != os.getuid() or directory.stat().st_mode & 0o077):
        raise SyncError(f"Make the state directory private and user-owned ({directory})")
    with sqlite3.connect(directory / "lock.sqlite", timeout=0) as lock:
        try:
            lock.execute("BEGIN IMMEDIATE")
        except sqlite3.OperationalError as error:
            if error.sqlite_errorcode == sqlite3.SQLITE_BUSY:
                raise SyncError("Another sync command is running") from None
            raise
        yield


def read_secret(path: Path) -> str:
    if not path.is_file():
        return ""
    if os.name == "posix":
        details = path.lstat()
        if (not stat.S_ISREG(details.st_mode) or details.st_uid != os.getuid()
                or details.st_mode & 0o077):
            raise SyncError(f"Insecure secret file permissions ({path})")
    return path.read_text(encoding="utf-8").strip()


def write_private(path: Path, value: str) -> None:
    fd, name = tempfile.mkstemp(dir=path.parent)
    tmp = Path(name)
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as output:
            output.write(value + "\n")
            output.flush()
            os.fsync(output.fileno())
        tmp.replace(path)
    finally:
        tmp.unlink(missing_ok=True)


class State:
    def __init__(self, database: sqlite3.Connection):
        self.db = database
        self.db.execute("CREATE TABLE IF NOT EXISTS pending (key TEXT PRIMARY KEY)")
        self.db.execute("CREATE TABLE IF NOT EXISTS confirmed (key TEXT PRIMARY KEY)")
        self.db.commit()

    def pending(self) -> list[str]:
        return [row[0] for row in self.db.execute("SELECT key FROM pending ORDER BY key")]

    def mark(self, key):
        with self.db:
            self.db.execute("INSERT INTO pending VALUES (?)", (key,))

    def clear(self, key):
        with self.db:
            self.db.execute("DELETE FROM pending WHERE key = ?", (key,))

    def known(self) -> set[str]:
        return {row[0] for row in self.db.execute("SELECT key FROM confirmed")}

    def confirm(self, keys):
        with self.db:
            self.db.executemany("INSERT OR IGNORE INTO confirmed VALUES (?)", ((key,) for key in keys))


def read_json(path: Path) -> dict:
    if not path.exists():
        return {}
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (ValueError, OSError):
        raise SyncError(f"Cannot read JSON from {path}") from None
    if not isinstance(data, dict):
        raise SyncError(f"Expected a JSON object in {path}")
    return data
