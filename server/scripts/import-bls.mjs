import { spawn } from "node:child_process";
import { createInterface } from "node:readline";
import { fileURLToPath } from "node:url";
import pg from "pg";

const connectionString = process.env.DATABASE_URL;
if (!connectionString) throw new Error("Set DATABASE_URL for the intended PostgreSQL database.");
if (process.argv.length > 3) throw new Error("Usage: node scripts/import-bls.mjs [BLS ZIP or XLSX]");
const pool = new pg.Pool({connectionString});
const db = await pool.connect();
let child;
try {
  await db.query("BEGIN");
  await db.query("SELECT pg_advisory_xact_lock(hashtext('dacho-me-bls-import'))");
  // The old release remains visible until the complete validated import commits.
  await db.query("DELETE FROM nutrition.bls_foods");
  child = spawn(process.env.BLS_PYTHON || "python3", [
    fileURLToPath(new URL("./prepare-bls.py",import.meta.url)), ...process.argv.slice(2),
  ],{stdio:["ignore","pipe","inherit"]});
  const completed = new Promise((resolve,reject)=>{
    child.once("error",reject);
    child.once("close",code=> code===0 ? resolve() : reject(new Error("BLS preparation failed.")));
  });
  // Attach a handler immediately; the stream is consumed before awaiting exit.
  completed.catch(()=>{});
  const lines = createInterface({input:child.stdout,crlfDelay:Infinity});
  let batch = [], count = 0;
  async function flush() {
    if (!batch.length) return;
    await db.query(`
      INSERT INTO nutrition.bls_foods
        (code,name,english_name,search_text,release,kcal,protein,carbs,fat,nutrients)
      SELECT code,name,english_name,search_text,release,kcal,protein,carbs,fat,nutrients
      FROM jsonb_to_recordset($1::jsonb) AS f(
        code text,name text,english_name text,search_text text,release text,
        kcal double precision,protein double precision,carbs double precision,fat double precision,nutrients jsonb)
    `,[JSON.stringify(batch)]);
    count += batch.length;
    batch = [];
  }
  for await (const line of lines) {
    batch.push(JSON.parse(line));
    if (batch.length >= 100) await flush();
  }
  await completed;
  await flush();
  if (count !== 7140) throw new Error("Unexpected BLS 4.0 record count: "+count);
  await db.query("COMMIT");
  console.log("Imported "+count+" BLS 4.0 foods. Personal profiles and historical entries are unchanged.");
} catch (error) {
  child?.kill();
  await db.query("ROLLBACK");
  throw error;
} finally {
  db.release();
  await pool.end();
}
