"""Maintenance promotion: actual disposable PostgreSQL copy and rollback in CI."""
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import tempfile
import unittest
from unittest.mock import patch
from types import SimpleNamespace
from urllib.parse import urlsplit, parse_qs

import maintenance as maint
import promote


class MaintenanceTests(unittest.TestCase):
    def test_https_probe_checks_identity_and_reopened_routes(self):
        with tempfile.TemporaryDirectory() as directory:
            release = Path(directory) / ("a" * 40 + "-sample_a")
            sha = "a" * 40
            asset = release / "web/assets" / f"release-{sha}.txt"
            marker = release / "server/dist/release-id"
            for file in (asset, marker):
                file.parent.mkdir(parents=True, exist_ok=True)
                file.write_text(sha + "\n")
            maintenance = ('{"ok":true,"maintenance":true,"release":"' + sha + '"}').encode()
            opened = ('{"ok":true,"release":"' + sha + '"}').encode()
            with patch.object(promote, "https_get") as fetch:
                fetch.side_effect = [maintenance, (sha + "\n").encode(), b"{}"]
                promote.verify_web(release, maintenance=True)
                self.assertEqual([call.args[1] for call in fetch.call_args_list],
                                 ["/api/health", f"/assets/release-{sha}.txt", "/manifest.json"])
                fetch.reset_mock(side_effect=True)
                fetch.side_effect = [opened, (sha + "\n").encode(), b"{}", b"<html></html>", b"{}"]
                promote.verify_web(release)
                self.assertEqual(fetch.call_args.args, ("app.dacho.me", "/api/account/access"))
                self.assertEqual(fetch.call_args.kwargs, {"expected_status": 401})
                fetch.side_effect = [b'{"ok":true,"release":"old"}']
                with self.assertRaisesRegex(RuntimeError, "unexpected backend or web release identity"):
                    promote.verify_web(release)

    def test_postcommit_failure_preserves_database_and_archives_journal(self):
        release = Path("/candidate")
        cfg = {"database": "dacho_fixture", "port": 55431}
        with (
            tempfile.TemporaryDirectory() as directory,
            patch.object(maint, "JOURNAL", Path(directory) / "active.json"),
            patch.object(maint, "db_info", return_value={"allow": True, "template": False, "limit": 1, "size": 1}),
            patch.object(maint, "require_checkpoint_capacity"), patch.object(promote, "old_link", return_value={"directory": True}),
            patch.object(maint, "mark"), patch.object(maint, "clear"), patch.object(maint, "stop"),
            patch.object(maint, "checkpoint"), patch.object(maint, "candidate_database"),
            patch.object(promote, "migrate"), patch.object(maint, "ledger"), patch.object(maint, "pending", return_value=[]),
            patch.object(promote, "switch"), patch.object(promote, "restart"),
            patch.object(promote, "verify_web", side_effect=[None, RuntimeError("Probe failed")]),
            patch.object(promote, "rollback_maintenance") as rollback,
            patch.object(maint, "archive_journal") as archive,
            patch.object(maint, "CONTROL", Path(directory)),
        ):
            with self.assertRaisesRegex(RuntimeError, "Traffic is open after migration"):
                promote.maintenance_release(release, None, cfg, [], ["0001-fixture.sql"])
            rollback.assert_not_called()
            self.assertEqual(archive.call_args.args[0]["phase"], "committed")
            self.assertEqual(archive.call_args.args[1], "postcheck")

    def test_checkpoint_retention_protects_recent_sets_and_unverified_databases(self):
        cfg = {"database": "dacho_fixture", "port": 55431}
        now = 100 * 86400
        with tempfile.TemporaryDirectory() as directory:
            control = Path(directory)
            databases = {}
            for number, (age, enabled) in enumerate(((45, False), (50, False), (60, False), (90, True)), 1):
                run = f"{number:016x}"
                database = "dacho_checkpoint_" + run
                dump = control / ("database-" + run + ".dump")
                dump.write_bytes(b"fixture")
                journal = control / ("success-" + run + ".json")
                journal.write_text(json.dumps({
                    "id": run, "phase": "committed", "config": cfg,
                    "original": {"oid": str(number)}, "checkpoint": database, "dump": str(dump),
                }))
                stamp = now - age * 86400
                os.utime(journal, (stamp, stamp))
                databases[database] = {"oid": str(number), "allow": enabled, "template": False, "size": 20}
            with (
                patch.object(maint, "CONTROL", control), patch.object(maint.time, "time", return_value=now),
                patch.object(maint, "MARKER", control / "maintenance"),
                patch.object(maint, "BLOCKED", control / "blocked"),
                patch.object(maint, "JOURNAL", control / "active.json"),
                patch.object(maint, "db_info", side_effect=lambda _, name: databases.get(name)),
                patch.object(maint, "no_clients"), patch.object(maint, "sql") as sql,
            ):
                rows = maint.checkpoint_inventory(cfg)
                self.assertEqual([row["eligible"] for row in rows], [False, False, True, False])
                with self.assertRaisesRegex(RuntimeError, "protected"):
                    maint.prune_checkpoint(cfg, rows[0]["id"])
                maint.MARKER.touch()
                with self.assertRaisesRegex(RuntimeError, "interrupted maintenance"):
                    maint.prune_checkpoint(cfg, rows[2]["id"])
                sql.assert_not_called()
                maint.MARKER.unlink()
                maint.prune_checkpoint(cfg, rows[2]["id"])
                sql.assert_called_once_with(cfg, 'DROP DATABASE "' + rows[2]["database"] + '"')
                self.assertFalse((control / ("database-" + rows[2]["id"] + ".dump")).exists())

    def test_pending_requires_matching_history(self):
        with tempfile.TemporaryDirectory() as directory:
            release = Path(directory)
            path = release / "server/dist/migrations"
            path.mkdir(parents=True)
            first = path / "0001-base.sql"
            first.write_text("SELECT 1;")
            (path / "0002-change.sql").write_text("SELECT 2;")
            rows = [{"name": first.name, "checksum": hashlib.sha256(first.read_bytes()).hexdigest()}]
            self.assertEqual(maint.pending(release, rows), ["0002-change.sql"])
            first.write_text("SELECT 3;")
            with self.assertRaisesRegex(RuntimeError, "history differs"):
                maint.pending(release, rows)

    def test_recovery_refuses_committed_database_rollback(self):
        with self.assertRaisesRegex(RuntimeError, "after traffic release"):
            maint.restore_database({}, {"phase": "committed"})

    def test_restore_saved_symlink_preserves_original(self):
        with tempfile.TemporaryDirectory() as directory:
            base = Path(directory)
            old, new = base / "old", base / "new"
            old.mkdir()
            new.mkdir()
            link = base / "server"
            link.symlink_to(old)
            saved = promote.old_link(link)
            promote.switch(link, new)
            promote.restore_saved_link(link, saved, new)
            self.assertEqual(link.resolve(), old)

    @unittest.skipUnless(os.environ.get("GITHUB_ACTIONS") == "true" and
                         os.environ.get("DACHO_TEST_POSTGRES_URL") and
                         os.environ.get("DACHO_TEST_RELEASE_RUNTIME_ROLE"),
                         "Disposable CI PostgreSQL administrator required.")
    def test_real_checkpoint_candidate_and_rollback(self):
        url = urlsplit(os.environ["DACHO_TEST_POSTGRES_URL"])
        port = int(parse_qs(url.query).get("port", [url.port or 5432])[0])
        role = os.environ["DACHO_TEST_RELEASE_RUNTIME_ROLE"]
        token = secrets.token_hex(6)
        name = "dacho_ci_" + token
        old = "dacho_checkpoint_" + token
        failed = "dacho_failed_" + token
        cfg = {"database": name, "port": port}
        real_command = maint.command

        def ci_command(config, tool, database):
            command = real_command(config, tool, database)
            return ["/usr/bin/sudo", "-n", "-u", "postgres", "--"] + command[4:]

        with tempfile.TemporaryDirectory() as directory, \
             patch.object(maint, "command", side_effect=ci_command), \
             patch.object(maint, "CONTROL", Path(directory)), \
             patch.object(maint, "JOURNAL", Path(directory) / "active.json"), \
             patch.object(maint.shutil, "disk_usage", return_value=type("Space", (), {"free": 10**12})()):
            try:
                maint.sql(cfg, f"CREATE DATABASE {maint.ident(name)} CONNECTION LIMIT 12")
                maint.sql(cfg, f"REVOKE CONNECT ON DATABASE {maint.ident(name)} FROM PUBLIC;"
                               f"GRANT CONNECT ON DATABASE {maint.ident(name)} TO {maint.ident(role)};"
                               f"ALTER DATABASE {maint.ident(name)} SET statement_timeout TO '15s';"
                               f"ALTER ROLE {maint.ident(role)} IN DATABASE {maint.ident(name)} SET work_mem TO '8MB'")
                maint.sql(cfg, """
                    CREATE SCHEMA identity;
                    CREATE TABLE identity.schema_migrations(version text PRIMARY KEY, name text, checksum text);
                    INSERT INTO identity.schema_migrations VALUES('0001','0001-fixture.sql','fixture');
                    CREATE TABLE identity.fixture(value text);
                    INSERT INTO identity.fixture VALUES('original');
                """, name)
                original = maint.db_info(cfg, name)
                expected_ledger = maint.ledger(cfg)
                def metadata():
                    return maint.sql(cfg, f"""
                        SELECT json_build_object('owner',pg_get_userbyid(datdba),
                          'acl',(SELECT json_agg(json_build_array(grantor,grantee,privilege_type,is_grantable)
                            ORDER BY grantor,grantee,privilege_type,is_grantable)
                            FROM aclexplode(datacl)),
                          'limit',datconnlimit,
                          'settings',(SELECT json_agg(json_build_array(setrole,setconfig) ORDER BY setrole)
                            FROM pg_db_role_setting WHERE setdatabase=pg_database.oid))
                        FROM pg_database WHERE datname='{name}'
                    """)
                original_metadata = metadata()
                state = {"original": original, "ledger": expected_ledger, "checkpoint": old,
                         "failed": failed, "dump": str(Path(directory) / "database.dump")}
                maint.checkpoint(cfg, state)
                maint.candidate_database(cfg, state)
                self.assertNotEqual(maint.db_info(cfg, name)["oid"], original["oid"])
                self.assertEqual(maint.db_info(cfg, old)["oid"], original["oid"])
                self.assertFalse(maint.db_info(cfg, old)["allow"])
                self.assertEqual(metadata(), original_metadata)
                self.assertEqual(maint.sql(cfg, "SELECT value FROM identity.fixture", name), "original")
                # Model a successful destructive migration followed by a failed
                # candidate health check: the exact original OID must return.
                maint.sql(cfg, "DROP TABLE identity.fixture; INSERT INTO identity.schema_migrations VALUES('0002','0002-fixture.sql','new')", name)
                maint.phase(state, "switching")
                maint.restore_database(cfg, state)
                self.assertEqual(maint.db_info(cfg, name)["oid"], original["oid"])
                self.assertEqual(maint.ledger(cfg), expected_ledger)
                self.assertEqual(maint.sql(cfg, "SELECT value FROM identity.fixture", name), "original")
                self.assertEqual(metadata(), original_metadata)
                self.assertFalse(maint.db_info(cfg, failed)["allow"])
                # Recovery can be resumed after a process interruption.
                maint.restore_database(cfg, state)
                self.assertEqual(maint.db_info(cfg, name)["oid"], original["oid"])
            finally:
                for db in (name, old, failed):
                    maint.sql(cfg, f"DROP DATABASE IF EXISTS {maint.ident(db)} WITH (FORCE)")


if __name__ == "__main__":
    unittest.main()
