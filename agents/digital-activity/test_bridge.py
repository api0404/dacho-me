import json
import sqlite3
import unittest
from unittest.mock import patch
import bridge

class BridgeTests(unittest.TestCase):
    def test_sanitization_and_overlap(self):
        start = bridge.stamp("2026-01-03T10:00:00Z")
        source = {"timestamp": bridge.iso(start-bridge.HOUR), "duration": 3*3600,
                  "data": {"app": r"C:\Private\code.exe", "title": "SECRET", "url": "https://secret.com/x"}}
        policy = {"blockedApps": [], "allowedApps": [], "blockedDomains": []}
        rows = bridge.sanitize("window", [source, source], start, start+bridge.HOUR, policy)
        self.assertEqual(rows, [{"start": bridge.iso(start), "end": bridge.iso(start+bridge.HOUR), "app": "code.exe"}])
        source["data"] = {"url":"https://example.com/private?token=secret", "incognito":False, "title":"SECRET"}
        rows = bridge.sanitize("browser", [source], start, start+bridge.HOUR, policy, "chrome")
        self.assertEqual(rows[0]["domain"], "example.com")
        self.assertNotIn("secret", json.dumps(rows))
        source["data"].pop("incognito")
        self.assertEqual(bridge.sanitize("browser",[source],start,start+bridge.HOUR,policy,"chrome"), [])
        for url in ["file:///tmp/x", "http://192.168.1.1/x", "https://secret.local", "https://user:pass@example.com/x", "http://localhost"]:
            self.assertIsNone(bridge.safe_domain(url))
    def test_durable_revision_and_lost_ack(self):
        db = sqlite3.connect(":memory:")
        db.executescript("CREATE TABLE meta(key TEXT PRIMARY KEY,value TEXT);CREATE TABLE snapshots(stream TEXT,hour INTEGER,revision INTEGER,digest TEXT,payload TEXT,pending INTEGER,PRIMARY KEY(stream,hour));")
        with db:
            bridge.put(db,"paused",False)
            bridge.queue(db,"afk",0,1000,[])
            bridge.queue(db,"afk",0,1000,[])
        def fail(*args):
            raise OSError("network")
        with self.assertRaises(OSError):
            bridge.flush(db,"token",fail)
        self.assertEqual(db.execute("SELECT revision,pending FROM snapshots").fetchone(),(1,1))
        def ack(url, body, token):
            self.assertEqual(body["partitions"][0]["revision"],1)
            return {"results":[{"index":0,"status":"duplicate","revision":1}]}
        bridge.flush(db,"token",ack)
        self.assertEqual(db.execute("SELECT revision,pending,payload FROM snapshots").fetchone(),(1,0,""))
        with db:
            bridge.queue(db,"afk",0,2000,[])
        self.assertEqual(db.execute("SELECT revision,pending FROM snapshots").fetchone(),(2,1))
    def test_probe_rejects_missing_overlap(self):
        event={"timestamp":"2026-01-03T10:00:00Z","duration":3600,"data":{"status":"not-afk"}}
        with patch.object(bridge,"request",return_value=[event]),patch.object(bridge,"read_events",return_value=[]):
            with self.assertRaises(bridge.BridgeError):
                bridge.overlap_probe("synthetic")

if __name__ == "__main__":
    unittest.main()
