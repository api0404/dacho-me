import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { inTransaction, postgresConnection, postgresPool } from "./postgres.js";

export async function verifyDatabaseMigrations() {
  const directory = new URL("../../migrations/", import.meta.url);
  const names = (await readdir(directory))
    .filter((name) => /^\d{4}-[a-z0-9-]+\.sql$/.test(name))
    .sort();
  const { rows } = await postgresConnection().query<{
    name: string;
    checksum: string;
  }>("SELECT name,checksum FROM identity.schema_migrations ORDER BY version");
  if (!names.length || rows.length < names.length)
    throw new Error(
      "Apply the release's PostgreSQL migrations before starting the service.",
    );
  for (const [index, name] of names.entries()) {
    const checksum = createHash("sha256")
      .update(await readFile(new URL(name, directory)))
      .digest("hex");
    if (rows[index].name !== name || rows[index].checksum !== checksum)
      throw new Error(
        "PostgreSQL schema history differs from the release at " + name + ".",
      );
  }
}

export async function checkDatabaseReadiness(maintenance: boolean) {
  await inTransaction(postgresPool(), async (db) => {
    await db.query("SET LOCAL statement_timeout = '1500ms'");
    const { rows } = await db.query(
      "SELECT 1 FROM identity.schema_migrations LIMIT 1",
    );
    if (!rows.length) throw new Error("Empty migration history.");
    if (maintenance) {
      // Check the required columns with the actual application role in one statement.
      await db.query(`SELECT
        (SELECT provider FROM integrations.connections LIMIT 0),
        (SELECT sport FROM physical_activity.sessions LIMIT 0),
        (SELECT id FROM training.sessions LIMIT 0),
        (SELECT id FROM occupancy.studios LIMIT 0)`);
    }
  });
}
