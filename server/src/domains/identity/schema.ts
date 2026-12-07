import type { Database } from "better-sqlite3";
export const initializeIdentitySchema = (db: Database) => {
  const hasModuleTable = Boolean(db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='user_modules'").get());
  db.transaction(() => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS user (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, email TEXT NOT NULL UNIQUE,
      emailVerified INTEGER NOT NULL DEFAULT 0, image TEXT,
      createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL,
      role TEXT, banned INTEGER DEFAULT 0, banReason TEXT, banExpires INTEGER
    );
    CREATE TABLE IF NOT EXISTS session (
      id TEXT PRIMARY KEY, expiresAt INTEGER NOT NULL, token TEXT NOT NULL UNIQUE,
      createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, ipAddress TEXT,
      userAgent TEXT, userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      impersonatedBy TEXT
    );
    CREATE TABLE IF NOT EXISTS account (
      id TEXT PRIMARY KEY, accountId TEXT NOT NULL, providerId TEXT NOT NULL,
      userId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      accessToken TEXT, refreshToken TEXT, idToken TEXT,
      accessTokenExpiresAt INTEGER, refreshTokenExpiresAt INTEGER, scope TEXT,
      password TEXT, createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS verification (
      id TEXT PRIMARY KEY, identifier TEXT NOT NULL, value TEXT NOT NULL,
      expiresAt INTEGER NOT NULL, createdAt INTEGER, updatedAt INTEGER
    );
    CREATE TABLE IF NOT EXISTS apikey (
      id TEXT PRIMARY KEY, configId TEXT NOT NULL DEFAULT 'default', name TEXT,
      start TEXT, referenceId TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      prefix TEXT, key TEXT NOT NULL, refillInterval INTEGER, refillAmount INTEGER,
      lastRefillAt INTEGER, enabled INTEGER DEFAULT 1, rateLimitEnabled INTEGER DEFAULT 1,
      rateLimitTimeWindow INTEGER, rateLimitMax INTEGER, requestCount INTEGER DEFAULT 0,
      remaining INTEGER, lastRequest INTEGER, expiresAt INTEGER,
      createdAt INTEGER NOT NULL, updatedAt INTEGER NOT NULL, permissions TEXT, metadata TEXT
    );
    CREATE TABLE IF NOT EXISTS invites (
      id TEXT PRIMARY KEY, token_hash TEXT NOT NULL UNIQUE,
      created_by_user_id TEXT NOT NULL REFERENCES user(id), created_at INTEGER NOT NULL,
      expires_at INTEGER NOT NULL, max_uses INTEGER NOT NULL CHECK(max_uses > 0),
      use_count INTEGER NOT NULL DEFAULT 0, revoked_at INTEGER
    );
    CREATE TABLE IF NOT EXISTS user_modules (
      user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
      files INTEGER NOT NULL CHECK(files IN (0,1)),
      atlas INTEGER NOT NULL CHECK(atlas IN (0,1))
    );
    CREATE TABLE IF NOT EXISTS user_profiles (
      user_id TEXT PRIMARY KEY REFERENCES user(id) ON DELETE CASCADE,
      instagram TEXT NOT NULL DEFAULT '', github TEXT NOT NULL DEFAULT '',
      website TEXT NOT NULL DEFAULT '', bio TEXT NOT NULL DEFAULT ''
    );
    CREATE INDEX IF NOT EXISTS session_user_id ON session(userId);
    CREATE INDEX IF NOT EXISTS apikey_reference_id ON apikey(referenceId);
    CREATE INDEX IF NOT EXISTS apikey_key ON apikey(key);
    CREATE INDEX IF NOT EXISTS invites_token_hash ON invites(token_hash);
  `);
  if (!hasModuleTable) {
    db.prepare("INSERT INTO user_modules (user_id,files,atlas) SELECT id,1,1 FROM user").run();
  }
  const columns = db.prepare("PRAGMA table_info(invites)").all() as { name: string }[];
  if (!columns.some((column) => column.name === "files"))
    db.exec("ALTER TABLE invites ADD COLUMN files INTEGER NOT NULL DEFAULT 1");
  if (!columns.some((column) => column.name === "atlas"))
    db.exec("ALTER TABLE invites ADD COLUMN atlas INTEGER NOT NULL DEFAULT 1");
  const grantColumns = db.prepare("PRAGMA table_info(user_modules)").all() as { name: string }[];
  const appModules = ["boostcamp", "nutrition"] as const;
  // Both apps previously allowed every signed-in account, including accounts without a grant row.
  if (appModules.some(module => !grantColumns.some(column => column.name === module)))
    db.exec("INSERT OR IGNORE INTO user_modules (user_id,files,atlas) SELECT id,0,0 FROM user");
  for (const module of appModules) {
    if (!grantColumns.some(column => column.name === module))
      db.exec(`ALTER TABLE user_modules ADD COLUMN ${module} INTEGER NOT NULL DEFAULT 1 CHECK (${module} IN (0,1))`);
    if (!columns.some(column => column.name === module))
      db.exec(`ALTER TABLE invites ADD COLUMN ${module} INTEGER NOT NULL DEFAULT 1 CHECK (${module} IN (0,1))`);
  }
  if (!grantColumns.some(column => column.name === "weight"))
    db.exec("ALTER TABLE user_modules ADD COLUMN weight INTEGER NOT NULL DEFAULT 0 CHECK (weight IN (0,1))");
  if (!columns.some(column => column.name === "weight"))
    db.exec("ALTER TABLE invites ADD COLUMN weight INTEGER NOT NULL DEFAULT 0 CHECK (weight IN (0,1))");
  for (const [table, existing] of [["user_modules", grantColumns], ["invites", columns]] as const) {
    if (!existing.some(column => column.name === "places"))
      db.exec(`ALTER TABLE ${table} ADD COLUMN places INTEGER NOT NULL DEFAULT 0 CHECK (places IN (0,1))`);
  }
  const profileColumns = db.prepare("PRAGMA table_info(user_profiles)").all() as { name: string }[];
  if (!profileColumns.some((column) => column.name === "slug"))
    db.exec("ALTER TABLE user_profiles ADD COLUMN slug TEXT");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS user_profiles_slug ON user_profiles(slug COLLATE NOCASE) WHERE slug IS NOT NULL");
  })();
};
