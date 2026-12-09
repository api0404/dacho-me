import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { pathToFileURL } from "node:url";
import pg from "pg";
import { z } from "zod";
import { migrationLock } from "./postgres-migrations.mjs";

const sourceSchema = z.object({
  owner: z.string().min(1),
  source: z.string().min(1),
  purposes: z.array(z.string().min(1)).min(1),
  schema: z.record(z.string(), z.unknown()).optional(),
  pages: z.array(z.looseObject({ id: z.string().min(1) })).optional(),
  expandedRelations: z.array(z.object({
    page: z.string().min(1), property: z.string().min(1), ids: z.array(z.string()),
  })).optional(),
  problem: z.string().optional(),
});

const extractionSchema = z.object({
  startedAt: z.iso.datetime(),
  finishedAt: z.iso.datetime(),
  results: z.array(sourceSchema).min(1),
});

export async function stageNotionSnapshot(input, pool) {
  const snapshot = createHash("sha256").update(input).digest("hex");
  const parsed = extractionSchema.safeParse(JSON.parse(input));
  if (!parsed.success) throw new Error("The protected Notion snapshot has an unexpected format.");
  const extraction = parsed.data;
  const target = await pool.connect();
  let releaseError;
  try {
    await target.query("BEGIN");
    await target.query("SELECT pg_advisory_xact_lock(hashtext($1))", [migrationLock]);
    await target.query(`
      CREATE SCHEMA IF NOT EXISTS migration_input;
      CREATE TABLE IF NOT EXISTS migration_input.notion_snapshots (
        id text PRIMARY KEY, extracted_from timestamptz NOT NULL, extracted_until timestamptz NOT NULL
      );
      CREATE TABLE IF NOT EXISTS migration_input.notion_sources (
        snapshot_id text NOT NULL REFERENCES migration_input.notion_snapshots (id) ON DELETE CASCADE,
        owner_id text NOT NULL REFERENCES identity."user" (id),
        source_id text NOT NULL,
        purposes text[] NOT NULL,
        schema_body jsonb,
        property_order text[] NOT NULL,
        problem text,
        PRIMARY KEY (snapshot_id, owner_id, source_id)
      );
      CREATE TABLE IF NOT EXISTS migration_input.notion_pages (
        snapshot_id text NOT NULL, owner_id text NOT NULL, source_id text NOT NULL,
        page_id text NOT NULL, body jsonb NOT NULL,
        PRIMARY KEY (snapshot_id, owner_id, source_id, page_id),
        FOREIGN KEY (snapshot_id, owner_id, source_id)
          REFERENCES migration_input.notion_sources (snapshot_id, owner_id, source_id) ON DELETE CASCADE
      );
      CREATE TABLE IF NOT EXISTS migration_input.notion_relations (
        snapshot_id text NOT NULL, owner_id text NOT NULL, source_id text NOT NULL,
        page_id text NOT NULL, property text NOT NULL, target_ids text[] NOT NULL,
        PRIMARY KEY (snapshot_id, owner_id, source_id, page_id, property),
        FOREIGN KEY (snapshot_id, owner_id, source_id, page_id)
          REFERENCES migration_input.notion_pages (snapshot_id, owner_id, source_id, page_id) ON DELETE CASCADE
      )
    `);
    await target.query(`
      CREATE TABLE IF NOT EXISTS migration_input.domain_imports (
        domain text PRIMARY KEY, snapshot_id text NOT NULL REFERENCES migration_input.notion_snapshots (id), summary jsonb NOT NULL
      );
      CREATE TABLE IF NOT EXISTS migration_input.transform_issues (
        snapshot_id text NOT NULL, owner_id text NOT NULL, source_id text NOT NULL, page_id text NOT NULL,
        domain text NOT NULL, reason text NOT NULL, PRIMARY KEY (snapshot_id,owner_id,source_id,page_id,domain),
        FOREIGN KEY (snapshot_id,owner_id,source_id,page_id)
          REFERENCES migration_input.notion_pages (snapshot_id,owner_id,source_id,page_id)
      )
    `);
    const created = await target.query(`
      INSERT INTO migration_input.notion_snapshots (id, extracted_from, extracted_until)
        VALUES ($1, $2, $3) ON CONFLICT (id) DO NOTHING
    `, [snapshot, extraction.startedAt, extraction.finishedAt]);

    let pages = 0;
    let relations = 0;
    for (const source of extraction.results) {
      const key = [snapshot, source.owner, source.source];
      const sourcePages = source.pages ?? [];
      const sourceRelations = source.expandedRelations ?? [];
      pages += sourcePages.length;
      relations += sourceRelations.length;
      if (!created.rowCount) continue;
      await target.query(`
        INSERT INTO migration_input.notion_sources (snapshot_id, owner_id, source_id, purposes, schema_body, property_order, problem)
          VALUES ($1, $2, $3, $4, $5, $6, $7)
      `, [...key, source.purposes, source.schema ?? null, Object.keys(source.schema?.properties ?? {}), source.problem ?? null]);
      for (let offset = 0; offset < sourcePages.length; offset += 200) {
        await target.query(`
          INSERT INTO migration_input.notion_pages (snapshot_id, owner_id, source_id, page_id, body)
            SELECT $1, $2, $3, page->>'id', page FROM jsonb_array_elements($4::jsonb) AS src(page)
        `, [...key, JSON.stringify(sourcePages.slice(offset, offset + 200))]);
      }
      for (const relation of sourceRelations) {
        await target.query(`
          INSERT INTO migration_input.notion_relations
            (snapshot_id, owner_id, source_id, page_id, property, target_ids) VALUES ($1, $2, $3, $4, $5, $6)
        `, [...key, relation.page, relation.property, relation.ids]);
      }
    }
    const { rows: [counts] } = await target.query(`
      SELECT
        (SELECT count(*) FROM migration_input.notion_sources WHERE snapshot_id=$1) AS sources,
        (SELECT count(*) FROM migration_input.notion_pages WHERE snapshot_id=$1) AS pages,
        (SELECT count(*) FROM migration_input.notion_relations WHERE snapshot_id=$1) AS relations
    `, [snapshot]);
    if (Number(counts.sources) !== extraction.results.length || Number(counts.pages) !== pages ||
        Number(counts.relations) !== relations) {
      throw new Error("PostgreSQL staging counts differ from the protected Notion snapshot.");
    }
    await target.query("COMMIT");
    return { sources: extraction.results.length, pages, relations, replay: !created.rowCount };
  } catch (error) {
    try {
      await target.query("ROLLBACK");
    } catch (rollbackError) {
      releaseError = rollbackError;
    }
    throw error;
  } finally {
    target.release(releaseError);
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const sourcePath = process.env.DACHO_NOTION_BACKUP;
  const connectionString = process.env.DATABASE_URL;
  if (!sourcePath || !connectionString) {
    throw new Error("Set DACHO_NOTION_BACKUP to a protected export and DATABASE_URL to a migrated rehearsal database.");
  }
  const pool = new pg.Pool({ connectionString });
  try {
    const input = await readFile(sourcePath, "utf8");
    const result = await stageNotionSnapshot(input, pool);
    console.log(`Notion staging ${result.replay ? "replay" : "import"} passed for ${result.sources} source bindings.`);
  } catch (error) {
    if (error.code) console.error(`Notion staging failed (database or file error ${error.code}).`);
    else console.error("Notion staging failed while validating the protected export.");
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
