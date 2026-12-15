"""Maintenance promotion: actual disposable PostgreSQL copy and rollback in CI."""
import hashlib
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
    def test_https_probe_respects_maintenance_gate(self):
        with patch.object(promote.subprocess, "run") as run:
            run.return_value = SimpleNamespace(stdout='{"ok":true,"maintenance":true}')
            promote.verify_web(maintenance=True)
            self.assertEqual([call.args[0][-1] for call in run.call_args_list],
                             ["https://dacho.me/api/health", "https://dacho.me/manifest.json"])
            run.reset_mock()
            run.return_value = SimpleNamespace(stdout='{"ok":true}')
            with self.assertRaisesRegex(RuntimeError, "did not confirm maintenance"):
                promote.verify_web(maintenance=True)
            self.assertEqual(run.call_count, 1)
            run.reset_mock()
            promote.verify_web()
            self.assertEqual(run.call_args.args[0][-1], "https://dacho.me/")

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
