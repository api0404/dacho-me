import { HttpError } from "../../shared/errors.js";
import { fingerprint } from "../../shared/intent.js";
import { inTransaction, postgresPool } from "../../shared/postgres.js";

export function postgresWriteReceipt<T>(
  user: string,
  operation: string,
  requestId: string,
  intent: unknown,
  save: () => T | Promise<T>,
  onReplay?: () => void,
): Promise<T> {
  const request = requestId.toLowerCase();
  const hash = fingerprint(intent);
  return inTransaction(postgresPool(), async (client) => {
    const key = [user, operation, request];
    const inserted = await client.query(
      `
      INSERT INTO core.write_receipts (user_id, operation, request_id, fingerprint) VALUES ($1,$2,$3,$4)
      ON CONFLICT (user_id,operation,request_id) DO NOTHING
    `,
      [...key, hash],
    );
    if (!inserted.rowCount) {
      const {
        rows: [prior],
      } = await client.query<{ fingerprint: string; result: T }>(
        "SELECT fingerprint,result FROM core.write_receipts WHERE user_id=$1 AND operation=$2 AND request_id=$3",
        key,
      );
      if (prior.fingerprint !== hash)
        throw new HttpError(
          409,
          "This request ID was already used with different details.",
        );
      onReplay?.();
      return prior.result;
    }
    // Canonical writes must use postgresConnection() or inTransaction() on the runtime pool.
    const result = await save();
    await client.query(
      "UPDATE core.write_receipts SET result=$4 WHERE user_id=$1 AND operation=$2 AND request_id=$3",
      [...key, JSON.stringify(result)],
    );
    return result;
  });
}
