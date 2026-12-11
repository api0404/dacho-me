import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import { modulesFor } from "../identity/modules.js";

export async function assertNotionAccount(user: string, lock = false) {
  const db = postgresConnection();
  const account = await db.query(
    `SELECT 1 FROM identity."user" WHERE id=$1
      AND (NOT coalesce(banned,false) OR "banExpires"<CURRENT_TIMESTAMP)${lock ? " FOR SHARE" : ""}`,
    [user],
  );
  if (!account.rowCount)
    throw new HttpError(
      403,
      "Notion access is no longer enabled for this account.",
    );
  if (lock)
    await db.query(
      "SELECT 1 FROM identity.user_modules WHERE user_id=$1 FOR SHARE",
      [user],
    );
}

export async function notionGrants(user: string, lock = false) {
  await assertNotionAccount(user, lock);
  return modulesFor(user);
}
