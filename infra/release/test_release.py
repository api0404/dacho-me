import io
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
            with (patch.object(promote, "assert_migration_setup"),
                  patch.object(promote.subprocess, "run") as run):
                run.return_value.stdout = '{"database":"dacho","role":"runtime","socket":"/run/postgresql","port":"5432"}'
                promote.migrate(release)
                probe, migrate = [call.args[0] for call in run.call_args_list]
                self.assertIn("--property=User=dacho", probe)
                self.assertIn("--runtime-target", probe)
                self.assertIn("--property=User=dacho-migrate", migrate)
                self.assertIn("--property=StateDirectory=dacho-release-backups", migrate)
                self.assertTrue(any(arg.startswith("--setenv=DACHO_MIGRATION_EXPECTED_TARGET=") for arg in migrate))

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
                  patch.object(promote, "restart", side_effect=lambda: events.append("restart")),
                  patch.object(promote.subprocess, "run")):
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
