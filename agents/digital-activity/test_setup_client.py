import unittest
import urllib.error
import setup_client
import bridge


class SetupTests(unittest.TestCase):
    def test_pairing_error_contains_status_not_body_or_url(self):
        error=urllib.error.HTTPError(bridge.PAIR_START,500,"secret message",{},None)
        text=setup_client.setup_error(error)
        self.assertIn("HTTP 500",text)
        self.assertIn("migrations",text)
        self.assertNotIn("secret",text)
        self.assertNotIn(bridge.PAIR_START,text)

    def test_pairing_code_validated(self):
        with self.assertRaises(bridge.BridgeError):
            setup_client.pairing_url("bad")
        self.assertTrue(setup_client.pairing_url("a"*43).endswith("#pair:"+"a"*43))

    def test_source_discovery_requires_creation_identity(self):
        self.assertEqual(list(setup_client.source_choices({
            "valid":{"type":"currentwindow","created":"2026-01-01"},
            "missing":{"type":"currentwindow"},"other":{"type":"afkstatus","created":"2026-01-01"}
        },"currentwindow")),["valid"])


if __name__=="__main__":
    unittest.main()
