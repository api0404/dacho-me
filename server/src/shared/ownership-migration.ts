import type { Database } from "better-sqlite3";
import { randomBytes } from "node:crypto";
import { adminEmail, adminName } from "./config.js";
import { hashPassword, id, now } from "./security.js";

const ownedTables = [
  "files",
  "pending_uploads",
  "bundles",
  "short_links",
  "landmark_projects",
];

export const migrateOwnership = async (db: Database) => {
  const hasOwnedData = ownedTables.some((table) =>
    Number(
      db
        .prepare<unknown[], { count: number }>(
          `SELECT COUNT(*) count FROM ${table}`,
        )
        .get()!.count,
    ),
  );
  let initialOwner = db
    .prepare<unknown[], { id: string }>(
      "SELECT id FROM user ORDER BY createdAt LIMIT 1",
    )
    .get();
  if (!initialOwner && hasOwnedData) {
    if (!adminEmail)
      throw new Error(
        "ADMIN_EMAIL is required for the one-time ownership migration.",
      );
    const userId = id();
    const timestamp = now();
    db.prepare(
      "INSERT INTO user (id,name,email,emailVerified,createdAt,updatedAt,role) VALUES (?,?,?,?,?,?,?)",
    ).run(userId, adminName, adminEmail, 1, timestamp, timestamp, "admin");
    db.prepare(
      "INSERT INTO account (id,accountId,providerId,userId,password,createdAt,updatedAt) VALUES (?,?,?,?,?,?,?)",
    ).run(
      id(),
      userId,
      "credential",
      userId,
      await hashPassword(randomBytes(48).toString("base64url")),
      timestamp,
      timestamp,
    );
    initialOwner = { id: userId };
  }
  if (initialOwner)
    for (const table of ownedTables)
      db.prepare(`UPDATE ${table} SET user_id=? WHERE user_id IS NULL`).run(
        initialOwner.id,
      );
  // Carry the old hard-coded homepage copy into the root owner's editable profile once.
  db.prepare(`INSERT OR IGNORE INTO user_profiles (user_id,bio,instagram,github)
    SELECT id,'technology, metabolism & enjoying life','n.dacho','api0404'
    FROM user WHERE role='admin' AND name=? AND (?='' OR email=?) ORDER BY createdAt LIMIT 1`)
    .run(adminName, adminEmail, adminEmail);
  for (const table of ownedTables) {
    if (
      db
        .prepare<unknown[], { name: string }>(`PRAGMA table_info(${table})`)
        .all()
        .some((column) => column.name === "device_id")
    )
      db.exec(`ALTER TABLE ${table} DROP COLUMN device_id`);
  }
  db.exec("DROP TABLE IF EXISTS devices");
};
