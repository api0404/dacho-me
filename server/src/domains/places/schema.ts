import type { Database } from "better-sqlite3";

export function initializePlacesSchema(db: Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS places_settings (
      user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
      timezone TEXT NOT NULL, retention_days INTEGER,
      street_map INTEGER NOT NULL DEFAULT 1 CHECK(street_map IN (0,1))
    );
    CREATE TABLE IF NOT EXISTS places_devices (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      name TEXT NOT NULL, credential_hash TEXT NOT NULL, tracker TEXT NOT NULL,
      created_at INTEGER NOT NULL, revoked_at INTEGER, last_received INTEGER,
      sync_enabled INTEGER NOT NULL DEFAULT 0, sync_requested INTEGER, sync_sent INTEGER,
      sync_remove INTEGER NOT NULL DEFAULT 0, sync_verified INTEGER,
      UNIQUE(user_id,id)
    );
    CREATE INDEX IF NOT EXISTS places_devices_user ON places_devices(user_id);
    CREATE TABLE IF NOT EXISTS places_zones (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      name TEXT NOT NULL, category TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL,
      radius INTEGER NOT NULL, color TEXT NOT NULL, icon TEXT NOT NULL, notes TEXT NOT NULL,
      enabled INTEGER NOT NULL, sync INTEGER NOT NULL, commute INTEGER NOT NULL,
      waypoint_stamp INTEGER NOT NULL, waypoint_name TEXT NOT NULL, UNIQUE(user_id,waypoint_stamp)
    );
    CREATE INDEX IF NOT EXISTS places_zones_user ON places_zones(user_id);
    CREATE TABLE IF NOT EXISTS places_categories (
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE, name TEXT NOT NULL COLLATE NOCASE,
      PRIMARY KEY(user_id,name)
    );
    CREATE TABLE IF NOT EXISTS places_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, device_id TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'owntracks', fingerprint TEXT NOT NULL, kind TEXT NOT NULL,
      stamp INTEGER NOT NULL, received INTEGER NOT NULL, lat REAL, lon REAL, accuracy REAL, vertical_accuracy REAL,
      altitude REAL, velocity REAL, battery INTEGER, charging INTEGER, motion TEXT, trigger TEXT,
      region TEXT, waypoint_stamp INTEGER, region_id TEXT, regions TEXT, transition TEXT, radius REAL,
      FOREIGN KEY (user_id,device_id) REFERENCES places_devices(user_id,id) ON DELETE CASCADE,
      UNIQUE(device_id,fingerprint)
    );
    CREATE INDEX IF NOT EXISTS places_events_user_time ON places_events(user_id,stamp,id);
    CREATE INDEX IF NOT EXISTS places_events_device_time ON places_events(user_id,device_id,stamp,id);
    CREATE INDEX IF NOT EXISTS places_events_geo ON places_events(user_id,lat,lon,stamp);
    CREATE TABLE IF NOT EXISTS places_deleted_ranges (
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      start INTEGER NOT NULL, end INTEGER NOT NULL, PRIMARY KEY(user_id,start)
    );
    CREATE TABLE IF NOT EXISTS places_device_waypoints (
      device_id TEXT NOT NULL REFERENCES places_devices(id) ON DELETE CASCADE,
      desc TEXT NOT NULL, stamp INTEGER NOT NULL, obsolete INTEGER NOT NULL DEFAULT 0,
      lat REAL NOT NULL, lon REAL NOT NULL, radius INTEGER NOT NULL,
      PRIMARY KEY(device_id,desc)
    );
    CREATE TABLE IF NOT EXISTS places_waypoint_keys (
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE, stamp INTEGER NOT NULL,
      PRIMARY KEY(user_id,stamp)
    );
  `);
  db.exec("CREATE TABLE IF NOT EXISTS places_defaults (id INTEGER PRIMARY KEY CHECK(id=1), street_map_since INTEGER NOT NULL)");
  db.prepare("INSERT OR IGNORE INTO places_defaults (id,street_map_since) VALUES (1,?)").run(Date.now());
  const devices = db.prepare("PRAGMA table_info(places_devices)").all() as { name: string }[];
  if (!devices.some(column => column.name === "source_kind"))
    db.exec("ALTER TABLE places_devices ADD COLUMN source_kind TEXT NOT NULL DEFAULT 'owntracks' CHECK(source_kind IN ('owntracks','shortcut'))");
  if (!devices.some(column => column.name === "linked_device_id"))
    db.exec("ALTER TABLE places_devices ADD COLUMN linked_device_id TEXT REFERENCES places_devices(id) ON DELETE SET NULL");
  const zones = db.prepare("PRAGMA table_info(places_zones)").all() as { name: string }[];
  if (!zones.some(column => column.name === "address"))
    db.exec("ALTER TABLE places_zones ADD COLUMN address TEXT");
  const settings = db.prepare("PRAGMA table_info(places_settings)").all() as { name: string }[];
  if (!settings.some(column => column.name === "street_map"))
    db.exec("ALTER TABLE places_settings ADD COLUMN street_map INTEGER NOT NULL DEFAULT 0 CHECK(street_map IN (0,1))");
  if (!settings.some(column => column.name === "bridge_minutes")) db.exec("ALTER TABLE places_settings ADD COLUMN bridge_minutes INTEGER NOT NULL DEFAULT 1440 CHECK(bridge_minutes BETWEEN 30 AND 1440)");
  if (!settings.some(column => column.name === "ongoing_minutes")) db.exec("ALTER TABLE places_settings ADD COLUMN ongoing_minutes INTEGER NOT NULL DEFAULT 360 CHECK(ongoing_minutes BETWEEN 0 AND 1440)");
  if (!settings.some(column => column.name === "geofence_hours")) db.exec("ALTER TABLE places_settings ADD COLUMN geofence_hours INTEGER NOT NULL DEFAULT 24 CHECK(geofence_hours BETWEEN 1 AND 24)");
}
