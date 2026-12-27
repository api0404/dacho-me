// Moves saved integration credentials to DACHO_CREDENTIAL_KEY. Run the built
// copy with the application's environment: node dist/scripts/reseal-credentials.mjs
import { credentialKey } from "../src/shared/config.js";
import { seal, unseal } from "../src/shared/credential-seal.js";
import { inTransaction, postgresPool } from "../src/shared/postgres.js";

if (!credentialKey) throw new Error("Set DACHO_CREDENTIAL_KEY first.");
const mysports = "global:occupancy:mysports";
const columns = [
  ["core.notion_connections", "token_sealed", "user_id owner,'notion-adapter' field"],
  ["core.notion_connections", "oauth_refresh_sealed", "user_id owner,'notion-oauth-refresh' field"],
  ["integrations.connections", "credential_secret",
    `CASE WHEN id='mysports' THEN '${mysports}' ELSE user_id END owner,
     CASE WHEN id='mysports' THEN 'member-credentials' WHEN provider='boostcamp' THEN 'boostcamp' ELSE 'provider:'||provider END field`],
  ["integrations.connections", "session_secret",
    `'${mysports}' owner,'member-session' field`, "AND id='mysports'"],
  ["school.sources", "secret", "user_id owner,'school:'||source field"],
  ["school.feeds", "token_secret", "user_id owner,'school:feed' field"],
];
const pool = postgresPool();
try {
  const result = await inTransaction(pool, async (db) => {
    let resealed = 0, unreadable = 0;
    for (const [table, column, identity, condition = ""] of columns) {
      const { rows } = await db.query(
        `SELECT ctid::text row,${column} value,${identity} FROM ${table} WHERE ${column} IS NOT NULL AND ${column} NOT LIKE 'v2.%' ${condition} FOR UPDATE`);
      for (const { row, value, owner, field } of rows) {
        let secret;
        try { secret = unseal(owner, field, value); }
        catch { unreadable++; console.error("Unreadable value in " + table + "." + column + "; left unchanged."); continue; }
        const updated = await db.query(`UPDATE ${table} SET ${column}=$1 WHERE ctid=$2::tid AND ${column}=$3`,
          [seal(owner, field, secret), row, value]);
        if (updated.rowCount !== 1) throw new Error("A credential changed while it was sealed again.");
        resealed++;
      }
    }
    return { resealed, unreadable };
  });
  console.log(JSON.stringify(result));
  if (result.unreadable) process.exitCode = 1;
} finally {
  await pool.end();
}
