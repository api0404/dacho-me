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

export const initializeLandmarkSchema = (db: Database) => {
  db.exec(`
    CREATE TABLE IF NOT EXISTS landmark_projects (
      id TEXT PRIMARY KEY, name TEXT NOT NULL, image_name TEXT NOT NULL UNIQUE,
      image_original_name TEXT NOT NULL, image_mime TEXT NOT NULL, image_size INTEGER NOT NULL,
      image_width INTEGER NOT NULL, image_height INTEGER NOT NULL, project_json TEXT NOT NULL,
      revision INTEGER NOT NULL DEFAULT 1, created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL,
      user_id TEXT NOT NULL REFERENCES user(id)
    );
    CREATE TABLE IF NOT EXISTS landmark_project_images (
      project_id TEXT NOT NULL REFERENCES landmark_projects(id) ON DELETE CASCADE,
      view TEXT NOT NULL CHECK(view IN ('front','profile')),
      image_name TEXT NOT NULL UNIQUE, image_original_name TEXT NOT NULL,
      image_mime TEXT NOT NULL, image_size INTEGER NOT NULL,
      image_width INTEGER NOT NULL, image_height INTEGER NOT NULL,
      PRIMARY KEY(project_id,view)
    );
  `);
  addColumn(db, "landmark_projects", "slug", "TEXT");
  addColumn(db, "landmark_projects", "user_id", "TEXT");
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS landmark_projects_slug ON landmark_projects(slug) WHERE slug IS NOT NULL;
    INSERT OR IGNORE INTO landmark_project_images (project_id,view,image_name,image_original_name,image_mime,image_size,image_width,image_height)
      SELECT id,CASE WHEN json_extract(project_json,'$.view')='profile' THEN 'profile' ELSE 'front' END,image_name,image_original_name,image_mime,image_size,image_width,image_height FROM landmark_projects;
    CREATE INDEX IF NOT EXISTS landmark_projects_updated_at ON landmark_projects(updated_at DESC);
  `);
};
