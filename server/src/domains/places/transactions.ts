import { inTransaction, postgresPool } from "../../shared/postgres.js";

export async function changePlaces<T>(
  user: string,
  operation: () => Promise<T>,
) {
  return inTransaction(postgresPool(), async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))", [
      "places:" + user,
    ]);
    return operation();
  });
}
