import type { Database } from "better-sqlite3";
const addColumn = (
  db: Database,
  table: string,
  name: string,
  definition: string,
) => {
  if (
    !db
      .prepare<unknown[], { name: string }>(`PRAGMA table_info(${table})`)
      .all()
      .some((column) => column.name === name)
  )
    db.exec(`ALTER TABLE ${table} ADD COLUMN ${name} ${definition}`);
};

export const initializeLibrarySchema = (db: Database) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS files (
      id TEXT PRIMARY KEY, stored_name TEXT NOT NULL UNIQUE, original_name TEXT NOT NULL,
      mime TEXT NOT NULL, size INTEGER NOT NULL, created_at INTEGER NOT NULL,
      expires_at INTEGER, visibility TEXT NOT NULL DEFAULT 'public', password_hash TEXT,
      user_id TEXT NOT NULL REFERENCES user(id), poster_name TEXT, status TEXT NOT NULL DEFAULT 'ready',
      source_hash TEXT, source_mime TEXT, transcode INTEGER NOT NULL DEFAULT 0,
      keep_location INTEGER NOT NULL DEFAULT 0, final_hash TEXT,
      mute_audio INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS pending_uploads (
      id TEXT PRIMARY KEY, temp_name TEXT NOT NULL, original_name TEXT NOT NULL,
      mime TEXT NOT NULL, expected_size INTEGER NOT NULL, received_size INTEGER NOT NULL DEFAULT 0,
      created_at INTEGER NOT NULL, visibility TEXT NOT NULL, expires_at INTEGER,
      password_hash TEXT, user_id TEXT NOT NULL REFERENCES user(id), transcode INTEGER NOT NULL DEFAULT 0,
      keep_location INTEGER NOT NULL DEFAULT 0, mute_audio INTEGER NOT NULL DEFAULT 0
    );
    CREATE TABLE IF NOT EXISTS bundles (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, created_at INTEGER NOT NULL,
      expires_at INTEGER, visibility TEXT NOT NULL DEFAULT 'public',
      password_hash TEXT, user_id TEXT NOT NULL REFERENCES user(id)
    );
    CREATE TABLE IF NOT EXISTS completed_uploads (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      fitness_category TEXT, size INTEGER NOT NULL, created_at INTEGER NOT NULL
    );
    CREATE INDEX IF NOT EXISTS completed_uploads_created_at ON completed_uploads(created_at);
    CREATE INDEX IF NOT EXISTS completed_uploads_file_id ON completed_uploads(file_id);
    CREATE TABLE IF NOT EXISTS bundle_files (
      bundle_id TEXT NOT NULL REFERENCES bundles(id) ON DELETE CASCADE,
      file_id TEXT NOT NULL REFERENCES files(id) ON DELETE CASCADE,
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (bundle_id, file_id)
    );
    CREATE TABLE IF NOT EXISTS short_links (
      id TEXT PRIMARY KEY, slug TEXT NOT NULL UNIQUE, name TEXT NOT NULL,
      target TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER,
      user_id TEXT NOT NULL REFERENCES user(id), access_count INTEGER NOT NULL DEFAULT 0,
      last_accessed_at INTEGER
    );
  `);
  addColumn(
    db,
    "pending_uploads",
    "keep_location",
    "INTEGER NOT NULL DEFAULT 0",
  );
  addColumn(db, "pending_uploads", "mute_audio", "INTEGER NOT NULL DEFAULT 0");
  addColumn(db, "pending_uploads", "fitness_category", "TEXT");
  addColumn(db, "files", "source_hash", "TEXT");
  addColumn(db, "files", "source_mime", "TEXT");
  addColumn(db, "files", "transcode", "INTEGER NOT NULL DEFAULT 0");
  addColumn(db, "files", "keep_location", "INTEGER NOT NULL DEFAULT 0");
  addColumn(db, "files", "final_hash", "TEXT");
  addColumn(db, "files", "mute_audio", "INTEGER NOT NULL DEFAULT 0");
  for (const table of ["files", "pending_uploads", "bundles", "short_links"])
    addColumn(db, table, "user_id", "TEXT");
  db.exec(`
    CREATE INDEX IF NOT EXISTS files_source_hash ON files(source_hash);
    CREATE INDEX IF NOT EXISTS short_links_created_at ON short_links(created_at DESC);
  `);
};
