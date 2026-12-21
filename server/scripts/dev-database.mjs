import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

export const demoUser = "local-dev";
export const demoEmail = "dev@example.test";
export const demoPassword = "dacho-local-dev";
export const devDatabase = "postgresql://dacho_dev:local-dev-only@127.0.0.1:55432/dacho_dev";
export const syncedDatabase = devDatabase + "_sync";

export function startDevPostgres() {
  try {
    execFileSync("docker", ["compose", "-f", "compose.dev.yml", "up", "-d", "--wait", "--wait-timeout", "90"], {
      cwd: fileURLToPath(new URL("../../", import.meta.url)), stdio: "inherit",
    });
  } catch {
    throw new Error("Could not start local PostgreSQL. Start Docker with Compose v2 and check port 55432.");
  }
}

export async function ensureDemoAccount(db, hashPassword) {
  const created = await db.query(`
    INSERT INTO identity."user" (id, name, email, "emailVerified", "createdAt", "updatedAt", role)
    VALUES ($1, 'Local Developer', $2, true, now(), now(), 'admin')
    ON CONFLICT (id) DO NOTHING
  `, [demoUser, demoEmail]);
  if (!created.rowCount) {
    await db.query(
      `UPDATE identity."user" SET role='admin' WHERE id=$1 AND role IS DISTINCT FROM 'admin'`,
      [demoUser],
    );
    return false;
  }
  await db.query(`
    INSERT INTO identity.account (id, "accountId", "providerId", "userId", password, "createdAt", "updatedAt")
    VALUES ($1, $2, 'credential', $2, $3, now(), now())
  `, [demoUser + "-credential", demoUser, await hashPassword(demoPassword)]);
  await db.query(`
    INSERT INTO identity.user_modules (user_id, files, atlas, boostcamp, nutrition, weight, places, digital_activity, journal)
    VALUES ($1, true, false, true, true, true, true, true, true)
  `, [demoUser]);
  return true;
}
