import io
import json
from pathlib import Path
import tarfile
import tempfile
import unittest
from unittest.mock import patch

import promote
from receive import extract_bundle, prepare


def bundle(name, kind=tarfile.REGTYPE):
    output = io.BytesIO()
    with tarfile.open(fileobj=output, mode="w:gz") as archive:
        item = tarfile.TarInfo(name)
        item.type = kind
        if kind == tarfile.REGTYPE:
            item.size = 4
            archive.addfile(item, io.BytesIO(b"test"))
        else:
            archive.addfile(item)
    output.seek(0)
    return output


class ReleaseTests(unittest.TestCase):
    def test_runtime_environment_uses_effective_values_after_systemd_overrides(self):
        service = {"MainPID": "42", "InvocationID": "live"}
        # Snapshot after systemd loaded the base file and drop-in files and
        # applied UnsetEnvironment. The base file may omit DATABASE_URL.
        raw = (b"APP_SETTING=base\0PGPORT=5434\0DATABASE_URL=postgresql://runtime@localhost/live\0"
               b"BETTER_AUTH_SECRET=private\0")
        status = "Uid:\t112\t112\t112\t112\nGid:\t113\t113\t113\t113\n"
        with (patch.object(promote, "live_service", return_value=service),
              patch.object(Path, "read_bytes", return_value=raw) as read,
              patch.object(Path, "read_text", return_value=status)):
            self.assertEqual(promote.runtime_environment(), (
                service, "112", "113", {"PGPORT": "5434", "DATABASE_URL": "postgresql://runtime@localhost/live"},
            ))
            read.assert_called_once_with()
            read.return_value = b"PGHOST=localhost\0PGDATABASE=defaults\0"
            with self.assertRaisesRegex(RuntimeError, "DATABASE_URL is missing"):
                promote.runtime_environment()

    def test_archive_restricts_paths_and_rejects_links(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            extract_bundle(bundle("server/dist/server.js"), root)
            self.assertEqual((root / "server/dist/server.js").read_bytes(), b"test")
            for name, kind in (("web/../../outside", tarfile.REGTYPE),
                               ("/web/absolute", tarfile.REGTYPE),
                               ("extra", tarfile.REGTYPE),
                               ("web/symlink", tarfile.SYMTYPE)):
                with self.subTest(name=name), self.assertRaises(ValueError):
                    extract_bundle(bundle(name, kind), root)

    def test_prepare_passes_environment_to_boostcamp_install(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            for path in ("server/dist/server.js", "server/package-lock.json", "web/index.html"):
                file = root / path
                file.parent.mkdir(parents=True, exist_ok=True)
                file.touch()
            with patch("receive.subprocess.run") as run:
                prepare(root)
            installs = [(args[0], kwargs["env"]) for args, kwargs in run.call_args_list if "pip" in args[0]]
            self.assertEqual(len(installs), 1)
            command, env = installs[0]
            self.assertEqual(Path(command[-1]).name, "boostcamp-requirements.txt")
            self.assertIsInstance(env["PATH"], str)

    def test_migration_uses_separate_service_accounts_and_verified_target(self):
        with tempfile.TemporaryDirectory() as directory:
            release = Path(directory)
            script = release / "server/dist/scripts/release-migrations.mjs"
            script.parent.mkdir(parents=True)
            script.touch()
            script.with_name("release-migration-protocol").write_text(promote.PROTOCOL + "\n")
            service = {"MainPID": "42", "InvocationID": "live"}
            env = {"DATABASE_URL": "postgresql://runtime:private@localhost/live"}
            target = {"database": "live", "role": "runtime", "pid": 42, "keys": [7, 8]}
            with (patch.object(promote, "assert_migration_setup"),
                  patch.object(promote, "runtime_environment", return_value=(service, "112", "113", env)),
                  patch.object(promote, "live_service", return_value=service),
                  patch.object(promote.selectors, "DefaultSelector") as selector,
                  patch.object(promote.subprocess, "Popen") as popen,
                  patch.object(promote.subprocess, "run") as run):
                selector.return_value.__enter__.return_value.select.return_value = [object()]
                process = popen.return_value.__enter__.return_value
                process.stdout.readline.return_value = json.dumps(target).encode()
                run.return_value.returncode = 0
                promote.migrate(release)
                probe, migrate = popen.call_args.args[0], run.call_args.args[0]
                self.assertIn("--property=User=112", probe)
                self.assertIn("--property=Group=113", probe)
                self.assertIn("--runtime-target-v2", probe)
                self.assertIn("--property=IPAddressDeny=any", probe)
                self.assertIn("--property=IPAddressAllow=localhost", probe)
                self.assertNotIn("private", " ".join(probe + migrate))
                self.assertEqual(json.loads(process.stdin.write.call_args.args[0]), env)
                self.assertIn("--property=User=dacho-migrate", migrate)
                self.assertIn("--property=PrivateNetwork=yes", migrate)
                self.assertIn("--property=StateDirectory=dacho-release-backups", migrate)
                expected = next(arg for arg in migrate if arg.startswith("--setenv=DACHO_MIGRATION_EXPECTED_TARGET="))
                self.assertEqual(json.loads(expected.split("=", 2)[2]), target)
                run.return_value.returncode = 1
                with self.assertRaisesRegex(RuntimeError, "migration preflight or execution failed"):
                    promote.migrate(release)
                with patch.object(promote, "live_service", return_value={**service, "MainPID": "43"}):
                    run.reset_mock()
                    with self.assertRaisesRegex(RuntimeError, "changed during"):
                        promote.migrate(release)
                    run.assert_not_called()
                process.stdout.readline.return_value = b'{"error":"auth","detail":"private"}'
                with self.assertRaisesRegex(RuntimeError, "rejected the runtime login") as error:
                    promote.migrate(release)
                self.assertNotIn("private", str(error.exception))
                run.assert_not_called()

    def test_migrations_run_before_switch_and_abort_without_restart(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            marker = root / "postgres-authoritative"
            marker.touch()
            runtime, web = root / "runtime", root / "web"
            runtime.mkdir()
            web.mkdir()
            release = root / "release"
            (release / "server/dist/migrations").mkdir(parents=True)
            (release / "web").mkdir()
            events = []
            with (patch.object(promote, "SERVER", runtime),
                  patch.object(promote, "WEB", web),
                  patch.object(promote, "POSTGRES_AUTHORITY", marker),
                  patch.object(promote.maint, "ensure_idle"),
                  patch.object(promote.maint, "config", return_value={"database":"dacho_me","port":5434}),
                  patch.object(promote, "runtime_environment"),
                  patch.object(promote, "verified_target") as witness,
                  patch.object(promote.maint, "verify_target"),
                  patch.object(promote.maint, "ledger"),
                  patch.object(promote.maint, "pending", return_value=[]),
                  patch.object(promote, "restart", side_effect=lambda: events.append("restart")),
                  patch.object(promote.subprocess, "run")):
                witness.return_value.__enter__.return_value = ({}, None)
                with patch.object(promote, "migrate", side_effect=RuntimeError("migration failed")):
                    with self.assertRaisesRegex(RuntimeError, "migration failed"):
                        promote.promote(release)
                self.assertFalse(runtime.is_symlink())
                self.assertFalse(web.is_symlink())
                self.assertEqual(events, [])
                def migrate(candidate):
                    self.assertEqual(candidate, release)
                    self.assertFalse(runtime.is_symlink())
                    events.append("migrate")
                with patch.object(promote, "migrate", side_effect=migrate):
                    promote.promote(release)
                self.assertEqual(events, ["migrate", "restart"])
                self.assertEqual(runtime.resolve(), release / "server")

    def test_first_release_and_following_release_restore_on_failure(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            runtime, web = root / "runtime", root / "web"
            runtime.mkdir()
            web.mkdir()
            (runtime / "old").touch()
            (web / "old").touch()
            release = root / "release"
            second = root / "second"
            for target in (release, second):
                (target / "server").mkdir(parents=True)
                (target / "web").mkdir()
            with (
                patch.object(promote, "SERVER", runtime),
                patch.object(promote, "WEB", web),
                patch.object(promote, "POSTGRES_AUTHORITY", root / "postgres-authoritative"),
            ):
                with patch.object(promote, "restart"), patch.object(promote.subprocess, "run", side_effect=OSError):
                    with self.assertRaises(OSError):
                        promote.promote(release)
                self.assertTrue((runtime / "old").is_file() and (web / "old").is_file())
                with patch.object(promote, "restart"), patch.object(promote.subprocess, "run"):
                    promote.promote(release)
                self.assertEqual(runtime.resolve(), release / "server")
                self.assertEqual(web.resolve(), release / "web")
                with patch.object(promote, "restart"), patch.object(promote.subprocess, "run", side_effect=OSError):
                    with self.assertRaises(OSError):
                        promote.promote(second)
                self.assertEqual(runtime.resolve(), release / "server")
                self.assertEqual(web.resolve(), release / "web")


if __name__ == "__main__":
    unittest.main()
