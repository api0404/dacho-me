import datetime as dt
import importlib.util
import json
import pathlib
import tempfile
import unittest
from unittest import mock

HERE = pathlib.Path(__file__).resolve().parent
spec = importlib.util.spec_from_file_location("dacho_backup", HERE / "dacho-backup.py")
backup = importlib.util.module_from_spec(spec)
spec.loader.exec_module(backup)
NOW = dt.datetime(2027, 1, 10, tzinfo=dt.timezone.utc)
KEY = "ssh-ed25519 " + "A" * 68


class BackupTest(unittest.TestCase):
    def test_one_recent_computer_is_enough(self):
        old, recent = NOW - dt.timedelta(days=9), NOW - dt.timedelta(days=2)
        self.assertIsNone(backup.freshness_warning({"pc": old, "laptop": recent}, old, NOW))
        self.assertIn("01 January", backup.freshness_warning({"pc": old}, old, NOW))
        self.assertIn("No computer", backup.freshness_warning({}, old, NOW))
        self.assertIsNone(backup.freshness_warning({}, recent, NOW))
        self.assertIn("No computer", backup.freshness_warning({"pc": NOW + dt.timedelta(days=99)}, old, NOW))

    def test_reports_reject_links_and_bad_content(self):
        with tempfile.TemporaryDirectory() as folder, mock.patch.object(backup, "STATUS", pathlib.Path(folder)):
            root = pathlib.Path(folder)
            good = json.dumps({"snapshot": NOW.isoformat()})
            (root / "pc.json").write_text(good)
            (root / "bom.json").write_text(good, encoding="utf-8-sig")
            (root / "link.json").symlink_to(root / "pc.json")
            (root / "bad.json").write_text("{")
            (root / "list.json").write_text("[]")
            (root / "naive.json").write_text('{"snapshot": "2027-01-01T00:00:00"}')
            (root / "bytes.json").write_bytes(b"\xff\xfe\xff")
            self.assertEqual(set(backup.read_reports()), {"pc", "bom"})

    def test_device_keys_are_restricted_and_replaced(self):
        with tempfile.TemporaryDirectory() as folder:
            keys = pathlib.Path(folder) / "authorized_keys"
            keys.write_text("")
            with mock.patch.object(backup, "KEYS", keys), mock.patch("builtins.print"), \
                    mock.patch.object(backup.Path, "read_text", autospec=True,
                                      side_effect=lambda p, *a: p.read_bytes().decode() if p == keys else "ssh-ed25519 host x"):
                backup.add_device("pc", KEY + " me@pc\r\n")
                backup.add_device("laptop", KEY)
                backup.add_device("pc", KEY.replace("A", "B"))
                self.assertEqual(keys.read_bytes().decode().splitlines(),
                                 [f"restrict {KEY} laptop", f"restrict {KEY.replace('A', 'B')} pc"])
                for name, key in (("../x", KEY), ("a b", KEY), ("pc", 'command="x" ' + KEY), ("pc", "ssh-rsa AAAA")):
                    with self.assertRaises(SystemExit):
                        backup.add_device(name, key)

    def test_counts_ignore_other_output(self):
        self.assertEqual(backup.table_counts("dump-exit 0\npublic.a\t3\nschool.b\t0\n"), {"public.a": 3, "school.b": 0})


if __name__ == "__main__":
    unittest.main()
