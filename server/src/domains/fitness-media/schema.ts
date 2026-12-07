import type BetterSqlite3 from "better-sqlite3";

export function initializeFitnessMediaSchema(db: BetterSqlite3.Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS fitness_media (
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
    CREATE INDEX IF NOT EXISTS fitness_media_gallery ON fitness_media(user_id, category, day DESC, time DESC, id);
    CREATE INDEX IF NOT EXISTS fitness_media_file ON fitness_media(file_id);
    CREATE INDEX IF NOT EXISTS fitness_media_parent ON fitness_media(parent_id);
    CREATE INDEX IF NOT EXISTS fitness_media_set ON fitness_media(user_id, set_page_id);

    CREATE TABLE IF NOT EXISTS fitness_lift_shares (
      token TEXT PRIMARY KEY,
      media_id TEXT NOT NULL UNIQUE REFERENCES fitness_media(id) ON DELETE CASCADE,
      snapshot TEXT NOT NULL,
      created_at INTEGER NOT NULL,
      expires_at INTEGER
    );

    -- These protections must also apply when the previous app release is running.
    CREATE TRIGGER IF NOT EXISTS fitness_media_guard_file
      BEFORE UPDATE OF visibility, expires_at ON files
      WHEN EXISTS (SELECT 1 FROM fitness_media WHERE file_id=OLD.id
        AND (NEW.expires_at IS NOT NULL OR (NEW.visibility != 'private' AND allow_sharing=0)))
      BEGIN SELECT RAISE(ABORT, 'Fitness media files must stay permanent. Only progress photos with sharing enabled can be shared.'); END;

    CREATE TRIGGER IF NOT EXISTS fitness_media_guard_collection
      BEFORE UPDATE OF visibility ON bundles
      WHEN NEW.visibility != 'private' AND EXISTS (
        SELECT 1 FROM bundle_files bf JOIN fitness_media m ON m.file_id=bf.file_id WHERE bf.bundle_id=OLD.id AND m.allow_sharing=0
      )
      BEGIN SELECT RAISE(ABORT, 'A collection with fitness media must stay private.'); END;

    CREATE TRIGGER IF NOT EXISTS fitness_media_guard_membership
      BEFORE INSERT ON bundle_files
      WHEN EXISTS (SELECT 1 FROM fitness_media WHERE file_id=NEW.file_id AND allow_sharing=0)
        AND EXISTS (SELECT 1 FROM bundles WHERE id=NEW.bundle_id AND visibility!='private')
      BEGIN SELECT RAISE(ABORT, 'Fitness media can only be added to private collections.'); END;
  `);
}
