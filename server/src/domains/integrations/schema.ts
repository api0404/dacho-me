import type { Database } from "better-sqlite3";

export function initializeIntegrationSchema(db: Database) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS mcp_oauth_grants (
      id TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
      scope TEXT NOT NULL, created_at INTEGER NOT NULL, expires_at INTEGER NOT NULL,
      revoked_at INTEGER, client_id TEXT
    );
    CREATE TABLE IF NOT EXISTS mcp_oauth_codes (
      hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES mcp_oauth_grants(id) ON DELETE CASCADE,
      redirect_uri TEXT NOT NULL, challenge TEXT NOT NULL, expires_at INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS mcp_oauth_tokens (
      hash TEXT PRIMARY KEY, grant_id TEXT NOT NULL REFERENCES mcp_oauth_grants(id) ON DELETE CASCADE,
      kind TEXT NOT NULL CHECK(kind IN ('access','refresh')), expires_at INTEGER NOT NULL,
      used_at INTEGER
    );
    CREATE INDEX IF NOT EXISTS mcp_oauth_tokens_grant ON mcp_oauth_tokens(grant_id);
    CREATE INDEX IF NOT EXISTS mcp_oauth_grants_user ON mcp_oauth_grants(user_id);
  `);
  const hasTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=?");
  if (!hasTable.get("mcp_oauth_consents")) {
    db.transaction(() => {
      db.exec(`
        CREATE TABLE mcp_oauth_consents (
          hash TEXT PRIMARY KEY, user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
          request_json TEXT NOT NULL, expires_at INTEGER NOT NULL
        )
      `);
      if (hasTable.get("mcp_oauth_pending")) db.prepare(`
        INSERT INTO mcp_oauth_consents (hash,user_id,request_json,expires_at)
        SELECT p.hash,s.userId,p.request_json,p.expires_at
        FROM mcp_oauth_pending p JOIN session s ON s.id=p.session_id
        WHERE p.expires_at>?
      `).run(Date.now());
    })();
  }
  const columns = db.pragma("table_info(mcp_oauth_grants)") as { name: string }[];
  if (!columns.some(column => column.name === "client_id"))
    db.exec("ALTER TABLE mcp_oauth_grants ADD COLUMN client_id TEXT");
}
