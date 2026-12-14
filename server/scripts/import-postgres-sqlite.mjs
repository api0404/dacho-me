import { pathToFileURL } from "node:url";
import { DatabaseSync } from "node:sqlite";
import pg from "pg";
import { migrationLock } from "./postgres-migrations.mjs";

const modules = ["files", "atlas", "boostcamp", "nutrition", "weight", "places"];
const tables = [
  {
    name: "user",
    columns: ["id", "name", "email", "emailVerified", "image", "createdAt", "updatedAt", "role",
      "banned", "banReason", "banExpires"],
    dates: ["createdAt", "updatedAt", "banExpires"],
    booleans: ["emailVerified", "banned"],
  },
  {
    name: "account",
    columns: ["id", "accountId", "providerId", "userId", "accessToken", "refreshToken", "idToken",
      "accessTokenExpiresAt", "refreshTokenExpiresAt", "scope", "password", "createdAt", "updatedAt"],
    dates: ["accessTokenExpiresAt", "refreshTokenExpiresAt", "createdAt", "updatedAt"],
  },
  {
    name: "verification",
    columns: ["id", "identifier", "value", "expiresAt", "createdAt", "updatedAt"],
    dates: ["expiresAt", "createdAt", "updatedAt"],
  },
  {
    name: "apikey",
    columns: ["id", "configId", "name", "start", "referenceId", "prefix", "key", "refillInterval",
      "refillAmount", "lastRefillAt", "enabled", "rateLimitEnabled", "rateLimitTimeWindow", "rateLimitMax",
      "requestCount", "remaining", "lastRequest", "expiresAt", "createdAt", "updatedAt", "permissions", "metadata"],
    dates: ["lastRefillAt", "lastRequest", "expiresAt", "createdAt", "updatedAt"],
    booleans: ["enabled", "rateLimitEnabled"],
  },
  {
    name: "invites",
    columns: ["id", "token_hash", "created_by_user_id", "created_at", "expires_at", "max_uses",
      "use_count", "revoked_at", ...modules],
    dates: ["created_at", "expires_at", "revoked_at"],
    booleans: modules,
  },
  { name: "user_modules", columns: ["user_id", ...modules], booleans: modules },
  { name: "user_profiles", columns: ["user_id", "instagram", "github", "website", "bio", "slug"] },
  {
    name: "mcp_oauth_grants", schema: "core",
    columns: ["id", "user_id", "scope", "created_at", "expires_at", "revoked_at", "client_id"],
    dates: ["created_at", "expires_at", "revoked_at"],
  },
  {
    name: "mcp_oauth_codes", schema: "core",
    columns: ["hash", "grant_id", "redirect_uri", "challenge", "expires_at"],
    dates: ["expires_at"],
  },
  {
    name: "mcp_oauth_tokens", schema: "core",
    columns: ["hash", "grant_id", "kind", "expires_at", "used_at"],
    dates: ["expires_at", "used_at"],
  },
  {
    name: "mcp_oauth_consents", schema: "core",
    columns: ["hash", "user_id", "request_json", "expires_at"],
    dates: ["expires_at"],
  },
  {
    name: "public_pages",
    columns: ["id", "user_id", "slug", "sort_order", "name", "bio", "instagram", "github", "website",
      "links", "featured", "seo_title", "seo_description", "introduction", "featured_title", "indexable"],
    select: { sort_order: "ROW_NUMBER() OVER (ORDER BY source.rowid)" },
    booleans: ["indexable"],
    sequence: "sort_order",
  },
  { name: "public_page_images", columns: ["page_id", "version", "mime", "bytes"] },
  { name: "public_page_migrations", columns: ["name"] },
  { name: "account_disk_cleanup", schema: "core", columns: ["directory", "name"], key: ["directory", "name"] },
  {
    name: "files", schema: "library",
    columns: ["id", "user_id", "stored_name", "original_name", "mime", "size", "created_at", "expires_at",
      "visibility", "password_hash", "poster_name", "status", "source_hash", "source_mime", "transcode",
      "keep_location", "final_hash", "mute_audio"],
    dates: ["created_at", "expires_at"],
    booleans: ["transcode", "keep_location", "mute_audio"],
  },
  {
    name: "pending_uploads", schema: "library",
    columns: ["id", "user_id", "temp_name", "original_name", "mime", "expected_size", "received_size",
      "created_at", "visibility", "expires_at", "password_hash", "transcode", "keep_location", "mute_audio", "fitness_category"],
    dates: ["created_at", "expires_at"],
    booleans: ["transcode", "keep_location", "mute_audio"],
  },
  {
    name: "completed_uploads", schema: "library",
    columns: ["id", "user_id", "file_id", "fitness_category", "size", "created_at"],
    dates: ["created_at"],
  },
  {
    name: "bundles", schema: "library", target: "collections",
    columns: ["id", "user_id", "name", "created_at", "expires_at", "visibility", "password_hash"],
    dates: ["created_at", "expires_at"],
  },
  {
    name: "bundle_files", schema: "library", target: "collection_files",
    columns: ["collection_id", "file_id", "user_id", "position"],
    select: { collection_id: "source.bundle_id", user_id: "(SELECT b.user_id FROM bundles b WHERE b.id=source.bundle_id)" },
    key: ["collection_id", "file_id"],
  },
  {
    name: "short_links", schema: "library",
    columns: ["id", "slug", "name", "target", "created_at", "expires_at", "user_id", "access_count", "last_accessed_at"],
    dates: ["created_at", "expires_at", "last_accessed_at"],
  },
  {
    name: "fitness_media", schema: "library",
    columns: ["id", "user_id", "file_id", "category", "day", "time", "perspective", "notes", "allow_sharing",
      "exercise_id", "session_id", "set_page_id", "set_id", "set_identity", "body_id", "parent_id", "created_at", "updated_at"],
    dates: ["created_at", "updated_at"],
    booleans: ["allow_sharing"],
  },
  {
    name: "fitness_lift_shares", schema: "library", target: "lift_shares",
    columns: ["token", "media_id", "snapshot", "created_at", "expires_at"],
    dates: ["created_at", "expires_at"],
  },
  {
    name: "landmark_projects", schema: "library", target: "archived_projects",
    columns: ["id", "name", "image_name", "image_original_name", "image_mime", "image_size", "image_width",
      "image_height", "project_json", "revision", "created_at", "updated_at", "slug", "user_id"],
    dates: ["created_at", "updated_at"],
    optional: true,
  },
  {
    name: "landmark_project_images", schema: "library", target: "archived_project_images",
    columns: ["project_id", "view", "image_name", "image_original_name", "image_mime", "image_size", "image_width", "image_height"],
    key: ["project_id", "view"],
    optional: true,
  },
  {
    name: "places_settings", schema: "places", target: "settings",
    columns: ["user_id", "timezone", "retention_days", "street_map", "bridge_minutes", "ongoing_minutes", "geofence_hours"],
    booleans: ["street_map"],
  },
  {
    name: "places_devices", schema: "places", target: "devices",
    columns: ["id", "user_id", "name", "credential_hash", "tracker", "created_at", "revoked_at", "last_received",
      "sync_enabled", "sync_requested", "sync_sent", "sync_remove", "sync_verified", "source_kind", "linked_device_id"],
    dates: ["created_at", "revoked_at", "last_received", "sync_requested", "sync_sent", "sync_verified"],
    booleans: ["sync_enabled", "sync_remove"],
  },
  {
    name: "places_zones", schema: "places", target: "zones",
    columns: ["id", "user_id", "name", "category", "lat", "lon", "radius", "color", "icon", "notes",
      "enabled", "sync", "commute", "waypoint_stamp", "waypoint_name", "address"],
    booleans: ["enabled", "sync", "commute"],
  },
  { name: "places_categories", schema: "places", target: "categories", columns: ["user_id", "name"], key: ["user_id", "name"] },
  {
    name: "places_events", schema: "places", target: "events",
    columns: ["id", "user_id", "device_id", "provider", "fingerprint", "kind", "stamp", "received", "lat", "lon",
      "accuracy", "vertical_accuracy", "altitude", "velocity", "battery", "charging", "motion", "trigger", "region",
      "waypoint_stamp", "region_id", "regions", "transition", "radius"],
    dates: ["stamp", "received"],
    sequence: "id",
    autoincrement: true,
  },
  {
    name: "places_deleted_ranges", schema: "places", target: "deleted_ranges", columns: ["user_id", "start", "end"],
    key: ["user_id", "start"], dates: ["start", "end"],
  },
  {
    name: "places_device_waypoints", schema: "places", target: "device_waypoints",
    columns: ["device_id", "desc", "stamp", "obsolete", "lat", "lon", "radius"],
    key: ["device_id", "desc"], booleans: ["obsolete"],
  },
  {
    name: "places_waypoint_keys", schema: "places", target: "waypoint_keys",
    columns: ["user_id", "stamp"], key: ["user_id", "stamp"],
  },
  {
    name: "places_defaults", schema: "places", target: "defaults",
    columns: ["id", "street_map_since"], dates: ["street_map_since"],
  },
  {
    name: "occupancy_connections", schema: "integrations", target: "connections",
    columns: ["provider", "credential_secret", "session_secret", "state", "last_success", "retry_at"],
    select: { provider: "source.id" }, key: ["id"], countWhere: "scope='system' AND provider='mysports'",
    dates: ["last_success", "retry_at"],
  },
  {
    name: "occupancy_studios", schema: "occupancy", target: "studios",
    columns: ["id", "connection_id", "tenant", "external_id", "name", "time_zone", "enabled", "shared",
      "next_run", "last_attempt", "last_success", "last_result", "forecast_due", "failures"],
    dates: ["next_run", "last_attempt", "last_success", "forecast_due"],
    booleans: ["enabled", "shared"],
    sequence: "id",
  },
  {
    name: "occupancy_observations", schema: "occupancy", target: "observations",
    columns: ["studio_id", "poll_slot", "sampled_at", "hour_start", "hour_end", "percentage"],
    key: ["studio_id", "poll_slot"], dates: ["poll_slot", "sampled_at", "hour_start", "hour_end"],
  },
  {
    name: "occupancy_provider_forecasts", schema: "occupancy", target: "provider_forecasts",
    columns: ["studio_id", "issued_hour", "issued_at", "target_start", "percentage"],
    key: ["studio_id", "issued_hour", "target_start"], dates: ["issued_hour", "issued_at", "target_start"],
  },
  { name: "occupancy_preferences", schema: "occupancy", target: "preferences", columns: ["user_id", "studio_id"] },
  { name: "occupancy_bedtimes", schema: "occupancy", target: "bedtimes", columns: ["user_id", "bedtime"] },
  {
    name: "weight_settings", schema: "body", target: "settings",
    columns: ["user_id", "legacy_weight_source", "fallback_target_kg"],
    select: { legacy_weight_source: "source.source", fallback_target_kg: "source.target" },
  },
  {
    name: "body_measurement_bookings", schema: "body", target: "legacy_measurement_bookings",
    columns: ["user_id", "source", "booking", "fingerprint", "page_id"], key: ["user_id", "source", "booking"],
  },
  {
    name: "goal_definition_history", schema: "goals", target: "definition_history",
    columns: ["sequence","user_id","record_id","changed_at","definition"], dates: ["changed_at"], sequence: "sequence",
  },
  {
    name: "mcp_write_receipts", schema: "core", target: "write_receipts",
    columns: ["user_id","operation","request_id","fingerprint","result"], key: ["user_id","operation","request_id"],
  },
  { name: "activity_settings", schema: "activity", target: "settings", columns: ["user_id","timezone"] },
  {
    name: "activity_keys", schema: "activity", target: "keys", columns: ["id","user_id","hash","name","created_at","last_used_at","revoked_at"],
    dates: ["created_at","last_used_at","revoked_at"],
  },
  {
    name: "activity_diagnostics", schema: "activity", target: "diagnostics", columns: ["user_id","attempted_at","successful_at","last_result"],
    dates: ["attempted_at","successful_at"],
  },
  {
    name: "boostcamp_connections", schema: "integrations", target: "connections",
    columns: ["user_id","provider","credential_secret","configuration","provider_state","state","interval_minutes","next_run","last_attempt","last_success","last_error","summary"],
    select: {
      provider: "'boostcamp'", credential_secret: "source.boostcamp_secret",
      configuration: "json_object('cutoff',source.cutoff)",
      provider_state: "json_object('latestWorkoutFinishedAt',CASE WHEN typeof(source.latest_workout_finished_at)='integer' THEN strftime('%Y-%m-%dT%H:%M:%fZ',source.latest_workout_finished_at/1000.0,'unixepoch') ELSE source.latest_workout_finished_at END)",
      state: "CASE WHEN source.boostcamp_secret IS NULL THEN 'disconnected' ELSE 'connected' END",
    },
    key: ["user_id","provider"], countWhere: "provider='boostcamp'",
    dates: ["next_run","last_attempt","last_success"],
  },
  {
    name: "boostcamp_runs", schema: "integrations", target: "sync_runs",
    columns: ["id","user_id","provider","started_at","finished_at","result","error","state"],
    select: { provider: "'boostcamp'", state: "CASE WHEN source.finished_at IS NULL THEN 'interrupted' WHEN source.error IS NULL THEN 'success' ELSE 'failed' END" },
    key: ["connection_id","id"], countWhere: "provider='boostcamp'", dates: ["started_at","finished_at"],
  },
  {
    name: "nutrition_target_history", schema: "nutrition", target: "target_history", optional: true,
    columns: ["user_id","effective_day","changed_at","kcal","protein","carbs","fat"], dates: ["changed_at"],
    key: ["user_id","changed_at"], select: Object.fromEntries(["kcal","protein","carbs","fat"].map(
      key => [key, "json_extract(source.targets, '$." + key + "')"])),
  },
];

const quote = name => '"' + name.replaceAll('"', '""') + '"';

function postgresValue(row, column, table) {
  const raw = row[column];
  const value = typeof raw === "bigint" && raw >= BigInt(Number.MIN_SAFE_INTEGER) && raw <= BigInt(Number.MAX_SAFE_INTEGER)
    ? Number(raw) : raw;
  if (value === null) return null;
  if (table.dates?.includes(column)) {
    const isIsoTimestamp = typeof value === "string" &&
      /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?(?:Z|[+-]\d{2}:\d{2})$/.test(value);
    const date = Number.isSafeInteger(value) || isIsoTimestamp ? new Date(value) : null;
    if (!date || Number.isNaN(date.valueOf())) {
      throw new Error(`Invalid SQLite timestamp in ${table.name}.${column}.`);
    }
    return date;
  }
  if (table.booleans?.includes(column)) {
    if (value !== 0 && value !== 1) throw new Error(`Invalid SQLite boolean in ${table.name}.${column}.`);
    return value === 1;
  }
  if (value instanceof Uint8Array) return Buffer.from(value);
  return typeof value === "bigint" ? value.toString() : value;
}

async function copyTable(source, target, table) {
  const name = quote(table.name);
  const targetName = quote(table.schema ?? "identity") + "." + quote(table.target ?? table.name);
  const columns = table.columns.map(quote);
  const placeholders = columns.map((_, index) => "$" + (index + 1));
  const key = (table.key ?? table.columns.slice(0, 1)).map(quote).join(", ");
  const result = { matched: 0, inserted: 0 };
  const selection = table.columns.map((column, index) =>
    (table.select?.[column] ?? "source." + columns[index]) + " AS " + columns[index]).join(", ");
  const absent = table.optional && !source.prepare("SELECT 1 FROM sqlite_schema WHERE name=? AND type='table'").get(table.name);
  const query = absent ? null : source.prepare(`SELECT ${selection} FROM ${name} AS source`);
  query?.setReadBigInts(true);
  const rows = query?.iterate() ?? [];
  for (const row of rows) {
    const values = table.columns.map(column => postgresValue(row, column, table));
    const { rowCount } = await target.query(
      `INSERT INTO ${targetName} (${columns.join(", ")}) VALUES (${placeholders.join(", ")}) ON CONFLICT (${key}) DO NOTHING`,
      values,
    );
    if (rowCount) {
      result.inserted++;
    } else {
      const match = await target.query(`SELECT 1 FROM ${targetName} WHERE ` +
        columns.map((column, index) => column + " IS NOT DISTINCT FROM " + placeholders[index]).join(" AND "), values);
      if (!match.rowCount) throw new Error(`Existing PostgreSQL row differs from the SQLite snapshot in ${table.name}.`);
      result.matched++;
    }
  }
  const { rows: [{ count }] } = await target.query(`SELECT count(*) FROM ${targetName}${table.countWhere ? " WHERE "+table.countWhere : ""}`);
  if (Number(count) !== result.matched + result.inserted) {
    throw new Error(`PostgreSQL contains extra rows outside the SQLite snapshot in ${table.name}.`);
  }
  if (table.sequence) {
    const { rows: [{ next }] } = await target.query(
      `SELECT COALESCE(max(${quote(table.sequence)}), 0) + 1 AS next FROM ${targetName}`,
    );
    const sequence = quote(table.schema ?? "identity") + "." + quote((table.target ?? table.name) + "_" + table.sequence + "_seq");
    let previous = 0n;
    if (table.autoincrement) {
      const cursor = source.prepare("SELECT seq FROM sqlite_sequence WHERE name=?");
      cursor.setReadBigInts(true);
      previous = cursor.get(table.name)?.seq ?? 0n;
    }
    const restart = BigInt(next) > previous ? BigInt(next) : previous + 1n;
    await target.query(`ALTER SEQUENCE ${sequence} RESTART WITH ${restart}`);
  }
  return result;
}

export async function importSqliteSnapshot(source, pool) {
  const target = await pool.connect();
  let releaseError, sourceReadOpen = false;
  try {
    source.exec("BEGIN");
    sourceReadOpen = true;
    await target.query("BEGIN");
    await target.query("SELECT pg_advisory_xact_lock(hashtext($1))", [migrationLock]);
    const result = {};
    for (const table of tables) result[table.name] = await copyTable(source, target, table);
    source.exec("COMMIT");
    sourceReadOpen = false;
    await target.query("COMMIT");
    return result;
  } catch (error) {
    if (sourceReadOpen) source.exec("ROLLBACK");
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
  const sourcePath = process.env.DACHO_SQLITE_BACKUP;
  const connectionString = process.env.DATABASE_URL;
  if (!sourcePath || !connectionString) {
    throw new Error("Set DACHO_SQLITE_BACKUP to a SQLite snapshot and DATABASE_URL to a migrated PostgreSQL target.");
  }
  const source = new DatabaseSync(sourcePath, { readOnly: true });
  const pool = new pg.Pool({ connectionString });
  try {
    const result = await importSqliteSnapshot(source, pool);
    console.log("SQLite import passed for " + Object.keys(result).length + " tables.");
  } catch (error) {
    // PostgreSQL may put row contents in its diagnostics.
    console.error(error.code ? `SQLite import failed (database error ${error.code}).` : error.message);
    process.exitCode = 1;
  } finally {
    source.close();
    await pool.end();
  }
}
