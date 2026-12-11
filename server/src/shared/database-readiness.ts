import { createHash } from "node:crypto";
import { readFile, readdir } from "node:fs/promises";
import { postgresConnection } from "./postgres.js";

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
