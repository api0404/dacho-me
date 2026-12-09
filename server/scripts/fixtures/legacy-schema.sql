CREATE TABLE user (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      emailVerified INTEGER NOT NULL DEFAULT 0, image TEXT,
      createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL,
      role TEXT, banned INTEGER DEFAULT 0, banReason TEXT, banExpires INTEGER
    );
CREATE TABLE session (
      id TEXT PRIMARY KEY, expiresAt INTEGER NOT NULL, token TEXT NOT NULL UNIQUE,
      createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, ipAddress TEXT,
      userAgent TEXT, userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      impersonatedBy TEXT
    );
CREATE TABLE account (
      id TEXT PRIMARY KEY, accountId TEXT NOT NULL, providerId TEXT NOT NULL,
      userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      accessToken TEXT, refreshToken TEXT, idToken TEXT,
      accessTokenExpiresAt INTEGER, refreshTokenExpiresAt INTEGER, scope TEXT,
      password TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
    );
CREATE TABLE verification (
      id TEXT PRIMARY KEY, identifier TEXT NOT NULL, value TEXT NOT NULL,
      expiresAt INTEGER NOT NULL, createdAt INTEGER, updatedAt INTEGER
    );
CREATE TABLE apikey (
      id TEXT PRIMARY KEY, configId TEXT NOT NULL DEFAULT 'default', name TEXT,
      start TEXT, referenceId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      prefix TEXT, key TEXT NOT NULL, refillInterval INTEGER, refillAmount INTEGER,
      lastRefillAt INTEGER, enabled INTEGER DEFAULT 1, rateLimitEnabled INTEGER DEFAULT 1,
      rateLimitTimeWindow INTEGER, rateLimitMax INTEGER, requestCount INTEGER DEFAULT 0,
      remaining INTEGER, lastRequest INTEGER, expiresAt INTEGER,
      createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, permissions TEXT, metadata TEXT
    );
CREATE TABLE invites (
      id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE,
      created_by_user_id TEXT NOT NULL REFERENCES user(id), created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, max_uses INTEGER NOT NULL CHECK(max_uses > 0),
      use_count INTEGER NOT NULL DEFAULT 0, revoked_at INTEGER
    , files INTEGER NOT NULL DEFAULT 1, atlas INTEGER NOT NULL DEFAULT 1, boostcamp INTEGER NOT NULL DEFAULT 1 CHECK (boostcamp IN (0,1)), nutrition INTEGER NOT NULL DEFAULT 1 CHECK (nutrition IN (0,1)), weight INTEGER NOT NULL DEFAULT 0 CHECK (weight IN (0,1)), places INTEGER NOT NULL DEFAULT 0 CHECK (places IN (0,1)));
CREATE TABLE user_modules (
      user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
      files INTEGER NOT NULL CHECK(files IN (0,1)),
      atlas INTEGER NOT NULL CHECK(atlas IN (0,1))
    , boostcamp INTEGER NOT NULL DEFAULT 1 CHECK (boostcamp IN (0,1)), nutrition INTEGER NOT NULL DEFAULT 1 CHECK (nutrition IN (0,1)), weight INTEGER NOT NULL DEFAULT 0 CHECK (weight IN (0,1)), places INTEGER NOT NULL DEFAULT 0 CHECK (places IN (0,1)));
CREATE TABLE user_profiles (
      user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
      instagram TEXT NOT NULL DEFAULT '', github TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT ''
    , slug TEXT);
CREATE INDEX session_user_id ON session(userId);
CREATE INDEX apikey_reference_id ON apikey(referenceId);
CREATE INDEX apikey_key ON apikey(key);
CREATE INDEX invites_token_hash ON invites(token_hash);
CREATE UNIQUE INDEX user_profiles_slug ON user_profiles(slug COLLATE NOCASE) WHERE slug IS NOT NULL;
CREATE TABLE mcp_oauth_grants (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      scope TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      revoked_at INTEGER, client_id TEXT
    );
CREATE TABLE mcp_oauth_codes (
      hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES mcp_oauth_grants(id) ON DELETE CASCADE,
      redirect_uri TEXT NOT NULL, challenge TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
CREATE TABLE mcp_oauth_tokens (
      hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES mcp_oauth_grants(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('access','refresh')), expires_at INTEGER NOT NULL,
      used_at INTEGER
    );
CREATE INDEX mcp_oauth_tokens_grant ON mcp_oauth_tokens(grant_id);
CREATE INDEX mcp_oauth_grants_user ON mcp_oauth_grants(user_id);
CREATE TABLE mcp_oauth_consents (
          hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
          request_json TEXT NOT NULL, expires_at INTEGER NOT NULL
        );
CREATE TABLE files (
      id TEXT PRIMARY KEY, stored_name TEXT NOT NULL UNIQUE, original_name TEXT NOT NULL,
      mime TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL,
      expires_at INTEGER, visibility TEXT NOT NULL DEFAULT 'public', password_hash TEXT,
      user_id TEXT NOT NULL REFERENCES user(id), poster_name TEXT, status TEXT NOT NULL DEFAULT 'ready',
      source_hash TEXT, source_mime TEXT, transcode INTEGER NOT NULL DEFAULT 0,
      keep_location INTEGER NOT NULL DEFAULT 0, final_hash TEXT,
      mute_audio INTEGER NOT NULL DEFAULT 0
    );
CREATE TABLE pending_uploads (
      id TEXT PRIMARY KEY, temp_name TEXT NOT NULL, original_name TEXT NOT NULL,
      mime TEXT NOT NULL, expected_size INTEGER NOT NULL, received_size INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, visibility TEXT NOT NULL, expires_at INTEGER,
      password_hash TEXT, user_id TEXT NOT NULL REFERENCES user(id), transcode INTEGER NOT NULL DEFAULT 0,
      keep_location INTEGER NOT NULL DEFAULT 0, mute_audio INTEGER NOT NULL DEFAULT 0
    , fitness_category TEXT);
CREATE TABLE bundles (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL,
      expires_at INTEGER, visibility TEXT NOT NULL DEFAULT 'public',
      password_hash TEXT, user_id TEXT NOT NULL REFERENCES user(id)
    );
CREATE TABLE completed_uploads (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      fitness_category TEXT, size INTEGER NOT NULL, created_at INTEGER NOT NULL
    );
CREATE INDEX completed_uploads_created_at ON completed_uploads(created_at);
CREATE INDEX completed_uploads_file_id ON completed_uploads(file_id);
CREATE TABLE bundle_files (
      bundle_id TEXT NOT NULL REFERENCES bundles(id) ON DELETE CASCADE,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (bundle_id, file_id)
    );
CREATE TABLE short_links (
      id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      target TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER,
      user_id TEXT NOT NULL REFERENCES user(id), access_count INTEGER NOT NULL DEFAULT 0,
      last_accessed_at INTEGER
    );
CREATE INDEX files_source_hash ON files(source_hash);
CREATE INDEX short_links_created_at ON short_links(created_at DESC);
CREATE TABLE fitness_media (
      id TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      category TEXT NOT NULL CHECK (category IN ('photo','recording','analysis')),
      day TEXT NOT NULL,
      time TEXT,
      perspective TEXT CHECK (perspective IN ('front','side','back','other')),
      notes TEXT NOT NULL DEFAULT '',
      allow_sharing INTEGER NOT NULL DEFAULT 0 CHECK (allow_sharing IN (0,1)),
      exercise_id TEXT,
      session_id TEXT,
      set_page_id TEXT,
      set_id TEXT,
      set_identity TEXT,
      body_id TEXT,
      parent_id TEXT REFERENCES fitness_media(id) ON DELETE CASCADE,
      created_at INTEGER NOT NULL,
      updated_at INTEGER NOT NULL
    );
CREATE INDEX fitness_media_gallery ON fitness_media(user_id, category, day DESC, time DESC, id);
CREATE INDEX fitness_media_file ON fitness_media(file_id);
CREATE INDEX fitness_media_parent ON fitness_media(parent_id);
CREATE INDEX fitness_media_set ON fitness_media(user_id, set_page_id);
CREATE TABLE fitness_lift_shares (
      token TEXT PRIMARY KEY,
      media_id TEXT NOT NULL UNIQUE REFERENCES fitness_media(id) ON DELETE CASCADE,
      snapshot TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER
    );
CREATE TRIGGER fitness_media_guard_file
      BEFORE UPDATE OF visibility, expires_at ON files
      WHEN EXISTS (SELECT 1 FROM fitness_media WHERE file_id=OLD.id
        AND (NEW.expires_at IS NOT NULL OR (NEW.visibility != 'private' AND allow_sharing=0)))
      BEGIN SELECT RAISE(ABORT, 'Fitness media files must stay permanent. Only progress photos with sharing enabled can be shared.'); END;
CREATE TRIGGER fitness_media_guard_collection
      BEFORE UPDATE OF visibility ON bundles
      WHEN NEW.visibility != 'private' AND EXISTS (
        SELECT 1 FROM bundle_files bf JOIN fitness_media m ON m.file_id=bf.file_id WHERE bf.bundle_id=OLD.id AND m.allow_sharing=0
      )
      BEGIN SELECT RAISE(ABORT, 'A collection with fitness media must stay private.'); END;
CREATE TRIGGER fitness_media_guard_membership
      BEFORE INSERT ON bundle_files
      WHEN EXISTS (SELECT 1 FROM fitness_media WHERE file_id=NEW.file_id AND allow_sharing=0)
        AND EXISTS (SELECT 1 FROM bundles WHERE id=NEW.bundle_id AND visibility!='private')
      BEGIN SELECT RAISE(ABORT, 'Fitness media can only be added to private collections.'); END;
CREATE TABLE places_settings (
      user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
      timezone TEXT NOT NULL, retention_days INTEGER,
      street_map INTEGER NOT NULL DEFAULT 1 CHECK(street_map IN (0,1))
    , bridge_minutes INTEGER NOT NULL DEFAULT 1440 CHECK(bridge_minutes BETWEEN 30 AND 1440), ongoing_minutes INTEGER NOT NULL DEFAULT 360 CHECK(ongoing_minutes BETWEEN 0 AND 1440), geofence_hours INTEGER NOT NULL DEFAULT 24 CHECK(geofence_hours BETWEEN 1 AND 24));
CREATE TABLE places_devices (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      name TEXT NOT NULL, credential_hash TEXT NOT NULL, tracker TEXT NOT NULL,
      created_at INTEGER NOT NULL, revoked_at INTEGER, last_received INTEGER,
      sync_enabled INTEGER NOT NULL DEFAULT 0, sync_requested INTEGER, sync_sent INTEGER,
      sync_remove INTEGER NOT NULL DEFAULT 0, sync_verified INTEGER, source_kind TEXT NOT NULL DEFAULT 'owntracks' CHECK(source_kind IN ('owntracks','shortcut')), linked_device_id TEXT REFERENCES places_devices(id) ON DELETE SET NULL,
      UNIQUE(user_id,id)
    );
CREATE INDEX places_devices_user ON places_devices(user_id);
CREATE TABLE places_zones (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      name TEXT NOT NULL, category TEXT NOT NULL, lat REAL NOT NULL, lon REAL NOT NULL,
      radius INTEGER NOT NULL, color TEXT NOT NULL, icon TEXT NOT NULL, notes TEXT NOT NULL,
      enabled INTEGER NOT NULL, sync INTEGER NOT NULL, commute INTEGER NOT NULL,
      waypoint_stamp INTEGER NOT NULL, waypoint_name TEXT NOT NULL, address TEXT, UNIQUE(user_id,waypoint_stamp)
    );
CREATE INDEX places_zones_user ON places_zones(user_id);
CREATE TABLE places_categories (
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE, name TEXT NOT NULL COLLATE NOCASE,
      PRIMARY KEY(user_id,name)
    );
CREATE TABLE places_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT, user_id TEXT NOT NULL, device_id TEXT NOT NULL,
      provider TEXT NOT NULL DEFAULT 'owntracks', fingerprint TEXT NOT NULL, kind TEXT NOT NULL,
      stamp INTEGER NOT NULL, received INTEGER NOT NULL, lat REAL, lon REAL, accuracy REAL, vertical_accuracy REAL,
      altitude REAL, velocity REAL, battery INTEGER, charging INTEGER, motion TEXT, trigger TEXT,
      region TEXT, waypoint_stamp INTEGER, region_id TEXT, regions TEXT, transition TEXT, radius REAL,
      FOREIGN KEY (user_id,device_id) REFERENCES places_devices(user_id,id) ON DELETE CASCADE,
      UNIQUE(device_id,fingerprint)
    );
CREATE INDEX places_events_user_time ON places_events(user_id,stamp,id);
CREATE INDEX places_events_device_time ON places_events(user_id,device_id,stamp,id);
CREATE INDEX places_events_geo ON places_events(user_id,lat,lon,stamp);
CREATE TABLE places_deleted_ranges (
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      start INTEGER NOT NULL, end INTEGER NOT NULL, PRIMARY KEY(user_id,start)
    );
CREATE TABLE places_device_waypoints (
      device_id TEXT NOT NULL REFERENCES places_devices(id) ON DELETE CASCADE,
      desc TEXT NOT NULL, stamp INTEGER NOT NULL, obsolete INTEGER NOT NULL DEFAULT 0,
      lat REAL NOT NULL, lon REAL NOT NULL, radius INTEGER NOT NULL,
      PRIMARY KEY(device_id,desc)
    );
CREATE TABLE places_waypoint_keys (
      user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE, stamp INTEGER NOT NULL,
      PRIMARY KEY(user_id,stamp)
    );
CREATE TABLE places_defaults (id INTEGER PRIMARY KEY CHECK(id=1), street_map_since INTEGER NOT NULL);
