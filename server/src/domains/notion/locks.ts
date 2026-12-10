import { postgresConnection, postgresPool } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { withAccountWrite } from "../identity/account-deletion.js";
import { NotionClient, NotionThrottle } from "./remote.js";
// Keep connections available for canonical requests while remote I/O holds a lock.
const maxConcurrentOperations = 2;
let operations = 0;

export async function notionLock<T>(user: string, action: () => Promise<T>): Promise<T> {
  if (operations >= maxConcurrentOperations) throw new HttpError(409, "Notion operations are busy. Retry shortly.");
  operations++;
  try {
    const client = await postgresPool().connect();
    let locked = false;
    let releaseError: Error | undefined;
    try {
      locked = (await client.query<{ locked: boolean }>(
        "SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked", ["notion:" + user])).rows[0].locked;
      if (!locked) throw new HttpError(409, "A Notion operation is running. Retry shortly.");
      return await withAccountWrite(user, action);
    } finally {
      if (locked) {
        try {
          await client.query("SELECT pg_advisory_unlock(hashtextextended($1,0))", ["notion:" + user]);
        } catch (error) {
          releaseError = error instanceof Error ? error : new Error("Notion lock release failed.");
        }
      }
      client.release(releaseError);
    }
  } finally {
    operations--;
  }
}

export async function notionClientFor(user: string, token: string) {
  const db = postgresConnection();
  const { rows: [state] } = await db.query<{ wait: number | null }>(`
    SELECT ceil(extract(epoch FROM retry_not_before-now()))::integer AS wait
    FROM core.notion_connections WHERE user_id=$1
  `, [user]);
  if (state?.wait && state.wait > 0) throw new NotionThrottle(state.wait);
  return new NotionClient(token, fetch, async seconds => {
    await db.query(`UPDATE core.notion_connections SET retry_not_before=greatest(retry_not_before, now()+make_interval(secs=>$2))
      WHERE user_id=$1`, [user, seconds]);
  });
}
