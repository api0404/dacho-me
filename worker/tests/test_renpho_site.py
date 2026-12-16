import unittest
from unittest.mock import patch
from renpho_site import execute, normalize

class RenphoWorkerTest(unittest.TestCase):
    def test_normalize_owner_and_epoch(self):
        row={"id":123,"bUserId":"1234","timeStamp":1767268800000,"weight":"78.2","bodyfat":13.5,"muscle":54,"bmi":0}
        self.assertEqual(normalize(row,"1234"),{"id":"123","at":"2026-01-01T12:00:00.000Z","kg":78.2,"metrics":{"bodyfat":13.5,"muscle":54}})
        with self.assertRaises(ValueError):
            normalize(row,"other")
        with self.assertRaises(ValueError):
            normalize({**row,"timeStamp":None},"1234")

    def test_explicit_profile_strict(self):
        with patch("renpho_site.RenphoClient") as factory:
            client=factory.from_session.return_value
            client.token_expires_at=None
            client.get_all_measurements.return_value=[{"id":"r","userId":"1234","timeStamp":1767268800,"weight":78}]
            value=execute({"action":"pull","accountId":"1234","token":"fake"})
            self.assertTrue(value["ok"])
            client.get_all_measurements.assert_called_once_with(profile_user_id="1234",strict=True,max_workers=1)
            factory.assert_not_called()
