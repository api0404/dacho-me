import { postgresPool } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { withAccountWrite } from "../identity/account-deletion.js";
export async function notionLock<T>(user: string, action: () => Promise<T>): Promise<T> {
  const client = await postgresPool().connect();
  let locked = false, releaseError: Error | undefined;
  try {
    locked = (await client.query<{locked:boolean}>("SELECT pg_try_advisory_lock(hashtextextended($1,0)) AS locked",["notion:"+user])).rows[0].locked;
    if (!locked) throw new HttpError(409,"A Notion operation is running. Retry shortly.");
    return await withAccountWrite(user,action);
  } finally {
    if (locked) try { await client.query("SELECT pg_advisory_unlock(hashtextextended($1,0))",["notion:"+user]); }
    catch (error) { releaseError = error instanceof Error ? error : new Error("Notion lock release failed."); }
    client.release(releaseError);
  }
}
