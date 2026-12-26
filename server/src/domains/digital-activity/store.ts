import { accountTimezone } from "../../shared/account-calendar.js";
import { createHash, randomBytes, randomUUID } from "node:crypto";
import {
  postgresConnection,
  postgresPool,
  inTransaction,
} from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { modulesFor } from "../identity/modules.js";
import { withAccountWrite } from "../identity/account-deletion.js";
import {
  partitionSchema,
  parse,
  MAX_RULES,
  ruleBatchSchema,
  rulesSchema,
  validPartition,
  type Partition,
  type Rule,
} from "./model.js";
import { HOUR } from "../activity/model.js";

const hash = (value: string) =>
  createHash("sha256").update(value).digest("hex");
const token = () => randomBytes(32).toString("base64url");
const columns =
  'id,label,browser_enabled AS "browserEnabled",created_at AS "createdAt",revoked_at AS "revokedAt",last_contact_at AS "lastContactAt",last_success_at AS "lastSuccessAt",agent_version AS "agentVersion",source_version AS "sourceVersion"';
export async function settings(user: string) {
  const {
    rows: [row],
  } = await postgresConnection().query<{
    timezone: string;
    retentionDays: number;
    purgedBefore: Date | null;
  }>(
    'SELECT timezone,retention_days AS "retentionDays",purged_before AS "purgedBefore" FROM digital_activity.settings WHERE user_id=$1',
    [user],
  );
  return {
    ...(row ?? { retentionDays: 365, purgedBefore: null }),
    timezone: await accountTimezone(user),
  };
}
export async function devices(user: string) {
  return (
    await postgresConnection().query(
      "SELECT " +
        columns +
        " FROM digital_activity.devices WHERE user_id=$1 ORDER BY created_at",
      [user],
    )
  ).rows;
}
async function insertDevice(
  user: string,
  label: string,
  browserEnabled: boolean,
  credentialHash: string,
) {
  const db = postgresConnection();
  await db.query('SELECT id FROM identity."user" WHERE id=$1 FOR UPDATE', [
    user,
  ]);
  const {
    rows: [count],
  } = await db.query<{ n: number; total: number }>(
    "SELECT count(*) FILTER(WHERE revoked_at IS NULL)::int AS n,count(*)::int AS total FROM digital_activity.devices WHERE user_id=$1",
    [user],
  );
  if (count.total >= 100)
    throw new HttpError(409, "Device history limit reached.");
  if (count.n >= 10)
    throw new HttpError(409, "Revoke an existing device first.");
  const id = randomUUID();
  await db.query(
    "INSERT INTO digital_activity.devices(user_id,id,label,token_hash,browser_enabled) VALUES($1,$2,$3,$4,$5)",
    [user, id, label, credentialHash, browserEnabled],
  );
  return id;
}

export async function createDevice(
  user: string,
  label: string,
  browserEnabled: boolean,
) {
  const secret = token();
  const id = await inTransaction(postgresPool(), () =>
    insertDevice(user, label, browserEnabled, hash(secret)),
  );
  return { id, token: secret };
}

export async function startPairing(
  credentialHash: string,
  browserEnabled: boolean,
) {
  const code = token();
  await postgresConnection().query(
    "INSERT INTO digital_activity.pairing_requests(code_hash,token_hash,browser_enabled) VALUES($1,$2,$3) ON CONFLICT(token_hash) DO UPDATE SET code_hash=excluded.code_hash, expires_at=excluded.expires_at, browser_enabled=excluded.browser_enabled",
    [hash(code), credentialHash, browserEnabled],
  );
  return { code };
}

export async function pairingDetails(code: string) {
  const {
    rows: [request],
  } = await postgresConnection().query<{ browserEnabled: boolean }>(
    'SELECT browser_enabled AS "browserEnabled" FROM digital_activity.pairing_requests WHERE code_hash=$1 AND expires_at>now()',
    [hash(code)],
  );
  if (!request)
    throw new HttpError(
      404,
      "Pairing request expired or already used. Restart pairing in the Windows client.",
    );
  return request;
}

export async function approvePairing(
  user: string,
  code: string,
  label: string,
) {
  return inTransaction(postgresPool(), async (db) => {
    const {
      rows: [request],
    } = await db.query<{ token_hash: string; browser_enabled: boolean }>(
      "DELETE FROM digital_activity.pairing_requests WHERE code_hash=$1 AND expires_at>now() RETURNING token_hash,browser_enabled",
      [hash(code)],
    );
    if (!request)
      throw new HttpError(
        404,
        "Pairing request expired or already used. Restart pairing in the Windows client.",
      );
    const id = await insertDevice(
      user,
      label,
      request.browser_enabled,
      request.token_hash,
    );
    return { id };
  });
}
export async function rotate(user: string, id: string) {
  const secret = token();
  const result = await postgresConnection().query(
    "UPDATE digital_activity.devices SET token_hash=$3 WHERE user_id=$1 AND id=$2 AND revoked_at IS NULL",
    [user, id, hash(secret)],
  );
  if (!result.rowCount) throw new HttpError(404, "Device unavailable.");
  return { id, token: secret };
}
export async function revoke(user: string, id: string) {
  const result = await postgresConnection().query(
    "UPDATE digital_activity.devices SET revoked_at=now() WHERE user_id=$1 AND id=$2 AND revoked_at IS NULL",
    [user, id],
  );
  if (!result.rowCount) throw new HttpError(404, "Device unavailable.");
  return { revoked: true };
}
export async function saveSettings(user: string, retentionDays: number) {
  return inTransaction(postgresPool(), async (db) => {
    await db.query('SELECT id FROM identity."user" WHERE id=$1 FOR UPDATE', [
      user,
    ]);
    // Never resurrect data after increasing retention: preserve a tombstone.
    const cutoff = new Date(
      Math.floor((Date.now() - retentionDays * 24 * HOUR) / HOUR) * HOUR,
    );
    await db.query(
      "DELETE FROM digital_activity.partitions WHERE user_id=$1 AND hour_start<$2",
      [user, cutoff],
    );
    await db.query(
      "INSERT INTO digital_activity.settings(user_id,timezone,retention_days,purged_before) VALUES($1,$2,$3,$4) ON CONFLICT(user_id) DO UPDATE SET timezone=excluded.timezone,retention_days=excluded.retention_days,purged_before=greatest(digital_activity.settings.purged_before,excluded.purged_before)",
      [user, await accountTimezone(user), retentionDays, cutoff],
    );
    return settings(user);
  });
}
function canonical(p: Partition) {
  const intervals = p.intervals.map((i) => ({
    ...i,
    start: new Date(i.start).toISOString(),
    end: new Date(i.end).toISOString(),
  }));
  // Stable order makes semantically reordered retries identical.
  const sorted = [
    ...new Map(intervals.map((i) => [JSON.stringify(i), i])).entries(),
  ]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([, i]) => i);
  return {
    ...p,
    hourStart: new Date(p.hourStart).toISOString(),
    observedThrough: new Date(p.observedThrough).toISOString(),
    intervals: sorted,
  };
}
async function withDevice<T>(
  authorization: string | undefined,
  work: (user: string, id: string, browserEnabled: boolean) => Promise<T>,
) {
  const match = /^Bearer ([A-Za-z0-9_-]{43})$/.exec(authorization ?? "");
  if (!match) throw new HttpError(401, "Invalid device credential.");
  const credential = hash(match[1]);
  const {
    rows: [candidate],
  } = await postgresConnection().query<{ user_id: string; id: string }>(
    "SELECT user_id,id FROM digital_activity.devices WHERE token_hash=$1 AND revoked_at IS NULL",
    [credential],
  );
  if (!candidate) throw new HttpError(401, "Invalid device credential.");
  const user = candidate.user_id;
  return withAccountWrite(user, () =>
    inTransaction(postgresPool(), async (db) => {
      // Same owner lock as deletion/settings; serialize all device writes for that owner.
      const account = await db.query(
        'SELECT id FROM identity."user" WHERE id=$1 AND (NOT coalesce(banned,false) OR "banExpires"<=now()) FOR UPDATE',
        [user],
      );
      if (!account.rowCount)
        throw new HttpError(403, "Digital Activity unavailable.");
      await db.query(
        "SELECT 1 FROM identity.user_modules WHERE user_id=$1 FOR SHARE",
        [user],
      );
      if (!(await modulesFor(user)).digital_activity)
        throw new HttpError(403, "Digital Activity unavailable.");
      const {
        rows: [device],
      } = await db.query<{ browser_enabled: boolean }>(
        "SELECT browser_enabled FROM digital_activity.devices WHERE user_id=$1 AND id=$2 AND token_hash=$3 AND revoked_at IS NULL FOR UPDATE",
        [user, candidate.id, credential],
      );
      if (!device) throw new HttpError(401, "Invalid device credential.");
      return work(user, candidate.id, device.browser_enabled);
    }),
  );
}
export async function deviceStatus(authorization: string | undefined) {
  return withDevice(authorization, async (_user, id, browserEnabled) => ({
    id,
    browserEnabled,
  }));
}
export async function setBrowserPolicy(
  user: string,
  id: string,
  browserEnabled: boolean,
) {
  const result = await postgresConnection().query(
    "UPDATE digital_activity.devices SET browser_enabled=$3 WHERE user_id=$1 AND id=$2 AND revoked_at IS NULL",
    [user, id, browserEnabled],
  );
  if (!result.rowCount) throw new HttpError(404, "Device unavailable.");
  return { browserEnabled };
}
export async function rules(user: string): Promise<Rule[]> {
  return (
    await postgresConnection().query<Rule>(
      "SELECT kind,pattern,category FROM digital_activity.category_rules WHERE user_id=$1 ORDER BY priority",
      [user],
    )
  ).rows;
}
// Match app rules using the same normalization as analytics.
const ruleKey = (rule: Rule) =>
  rule.kind +
  ":" +
  (rule.kind === "app"
    ? rule.pattern.toLowerCase().replace(/\.exe$/, "")
    : rule.pattern);

export async function upsertRules(user: string, input: Rule[]) {
  const items = parse(ruleBatchSchema, input);
  const keys = new Set(items.map(ruleKey));
  if (keys.size !== items.length)
    throw new HttpError(400, "Duplicate digital activity rule in batch.");
  return inTransaction(postgresPool(), async (db) => {
    await db.query('SELECT id FROM identity."user" WHERE id=$1 FOR UPDATE', [
      user,
    ]);
    const existing = await rules(user);
    // Explicitly supplied rules take precedence; preserve all unrelated rules
    // and their relative order. Never silently truncate the configured rules.
    const merged = [
      ...items,
      ...existing.filter((rule) => !keys.has(ruleKey(rule))),
    ];
    if (merged.length > MAX_RULES)
      throw new HttpError(
        400,
        `The limit of ${MAX_RULES} digital activity rules would be exceeded.`,
      );
    return saveRules(user, parse(rulesSchema, merged));
  });
}
export async function deleteRules(
  user: string,
  input: Pick<Rule, "kind" | "pattern">[],
) {
  const validated = parse(
    ruleBatchSchema,
    input.map((rule) => ({ ...rule, category: "Validation" })),
  );
  const keys = new Set(validated.map(ruleKey));
  return inTransaction(postgresPool(), async (db) => {
    await db.query('SELECT id FROM identity."user" WHERE id=$1 FOR UPDATE', [
      user,
    ]);
    return saveRules(
      user,
      (await rules(user)).filter((rule) => !keys.has(ruleKey(rule))),
    );
  });
}
export async function renameCategory(user: string, from: string, to: string) {
  return inTransaction(postgresPool(), async (db) => {
    await db.query('SELECT id FROM identity."user" WHERE id=$1 FOR UPDATE', [
      user,
    ]);
    return saveRules(
      user,
      parse(
        rulesSchema,
        (await rules(user)).map((rule) =>
          rule.category === from ? { ...rule, category: to } : rule,
        ),
      ),
    );
  });
}
export async function saveRules(user: string, items: Rule[]) {
  return inTransaction(postgresPool(), async (db) => {
    await db.query('SELECT id FROM identity."user" WHERE id=$1 FOR UPDATE', [
      user,
    ]);
    await db.query(
      "DELETE FROM digital_activity.category_rules WHERE user_id=$1",
      [user],
    );
    if (items.length)
      await db.query(
        `INSERT INTO digital_activity.category_rules(user_id,priority,kind,pattern,category)
      SELECT $1,(j.ordinality-1)::int,j.value->>'kind',j.value->>'pattern',j.value->>'category' FROM jsonb_array_elements($2::jsonb) WITH ORDINALITY j(value,ordinality)`,
        [user, JSON.stringify(items)],
      );
    return rules(user);
  });
}
export async function ingest(
  authorization: string | undefined,
  items: unknown[],
  metadata: { agentVersion?: string; sourceVersion?: string } = {},
) {
  return withDevice(authorization, async (user, deviceId, browserEnabled) => {
    const db = postgresConnection(),
      config = await settings(user),
      now = Date.now(),
      results = [];
    for (const [index, raw] of items.entries()) {
      const parsed = partitionSchema.safeParse(raw);
      if (
        !parsed.success ||
        !validPartition(parsed.data, now, config.retentionDays) ||
        (parsed.data.stream === "browser" && !browserEnabled)
      ) {
        results.push({ index, status: "rejected", code: "invalid_partition" });
        continue;
      }
      const p = canonical(parsed.data),
        args = [user, deviceId, p.stream, p.hourStart];
      if (
        config.purgedBefore &&
        Date.parse(p.hourStart) < config.purgedBefore.getTime()
      ) {
        results.push({ index, status: "rejected", code: "retention_expired" });
        continue;
      }
      const deleted = await db.query(
        "SELECT 1 FROM digital_activity.deleted_ranges WHERE user_id=$1 AND from_hour<=$2 AND to_hour>$2 LIMIT 1",
        [user, p.hourStart],
      );
      if (deleted.rowCount) {
        results.push({ index, status: "rejected", code: "deleted_range" });
        continue;
      }
      const digest = hash(JSON.stringify(p));
      const {
        rows: [prior],
      } = await db.query<{ revision: string; payload_hash: string }>(
        "SELECT revision,payload_hash FROM digital_activity.partitions WHERE user_id=$1 AND device_id=$2 AND stream=$3 AND hour_start=$4",
        args,
      );
      if (prior && Number(prior.revision) >= p.revision) {
        results.push({
          index,
          status:
            Number(prior.revision) > p.revision
              ? "stale"
              : prior.payload_hash === digest
                ? "duplicate"
                : "rejected",
          revision: Number(prior.revision),
          ...(Number(prior.revision) === p.revision &&
          prior.payload_hash !== digest
            ? { code: "revision_conflict" }
            : {}),
        });
        continue;
      }
      await db.query(
        "INSERT INTO digital_activity.partitions(user_id,device_id,stream,hour_start,revision,payload_hash,observed_through) VALUES($1,$2,$3,$4,$5,$6,$7) ON CONFLICT(user_id,device_id,stream,hour_start) DO UPDATE SET revision=excluded.revision,payload_hash=excluded.payload_hash,observed_through=excluded.observed_through,received_at=now()",
        [...args, p.revision, digest, p.observedThrough],
      );
      await db.query(
        "DELETE FROM digital_activity.intervals WHERE user_id=$1 AND device_id=$2 AND stream=$3 AND hour_start=$4",
        args,
      );
      if (p.intervals.length)
        await db.query(
          `INSERT INTO digital_activity.intervals(user_id,device_id,stream,hour_start,ordinal,start_at,end_at,app,domain,afk)
        SELECT $1,$2,$3,$4,(j.ordinality-1)::int,(j.value->>'start')::timestamptz,(j.value->>'end')::timestamptz,coalesce(j.value->>'app',j.value->>'browserApp'),j.value->>'domain',j.value->>'status' FROM jsonb_array_elements($5::jsonb) WITH ORDINALITY j(value,ordinality)`,
          [...args, JSON.stringify(p.intervals)],
        );
      results.push({ index, status: "accepted", revision: p.revision });
    }
    await db.query(
      "UPDATE digital_activity.devices SET last_contact_at=now(),last_success_at=CASE WHEN $3 THEN now() ELSE last_success_at END,agent_version=coalesce($4,agent_version),source_version=coalesce($5,source_version) WHERE user_id=$1 AND id=$2",
      [
        user,
        deviceId,
        results.some(
          (r) => r.status === "accepted" || r.status === "duplicate",
        ),
        metadata.agentVersion ?? null,
        metadata.sourceVersion ?? null,
      ],
    );
    return { results };
  });
}
export async function erase(user: string, from: number, to: number) {
  const first = new Date(Math.floor(from / HOUR) * HOUR),
    last = new Date(Math.ceil(to / HOUR) * HOUR);
  return inTransaction(postgresPool(), async (db) => {
    await db.query('SELECT id FROM identity."user" WHERE id=$1 FOR UPDATE', [
      user,
    ]);
    await db.query(
      "INSERT INTO digital_activity.deleted_ranges(user_id,from_hour,to_hour) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
      [user, first, last],
    );
    const result = await db.query(
      "DELETE FROM digital_activity.partitions WHERE user_id=$1 AND hour_start>=$2 AND hour_start<$3",
      [user, first, last],
    );
    return {
      deletedPartitions: result.rowCount,
      from: first.toISOString(),
      to: last.toISOString(),
    };
  });
}
export async function pruneDigitalActivity() {
  await postgresConnection().query(
    "DELETE FROM digital_activity.pairing_requests WHERE expires_at<=now()",
  );
  const { rows } = await postgresConnection().query<{ user_id: string }>(
    "SELECT DISTINCT user_id FROM digital_activity.partitions",
  );
  for (const { user_id: user } of rows)
    await inTransaction(postgresPool(), async (db) => {
      await db.query('SELECT id FROM identity."user" WHERE id=$1 FOR UPDATE', [
        user,
      ]);
      const config = await settings(user),
        cutoff = new Date(
          Math.floor((Date.now() - config.retentionDays * 24 * HOUR) / HOUR) *
            HOUR,
        );
      const removed = await db.query(
        "DELETE FROM digital_activity.partitions WHERE user_id=$1 AND hour_start<$2",
        [user, cutoff],
      );
      if (removed.rowCount)
        await db.query(
          "INSERT INTO digital_activity.settings(user_id,purged_before) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET purged_before=greatest(digital_activity.settings.purged_before,excluded.purged_before)",
          [user, cutoff],
        );
    });
}
export async function exportDigital(user: string, first: number, last: number) {
  return inTransaction(postgresPool(), async (db) => {
    await db.query("SET TRANSACTION ISOLATION LEVEL REPEATABLE READ READ ONLY");
    const args = [
      user,
      new Date(Math.floor(first / HOUR) * HOUR),
      new Date(last),
    ];
    const { rows } = await db.query(
      "SELECT device_id,stream,hour_start,revision,observed_through,received_at FROM digital_activity.partitions WHERE user_id=$1 AND hour_start>=$2 AND hour_start<$3 ORDER BY hour_start,device_id,stream LIMIT 20001",
      args,
    );
    const intervals = (
      await db.query(
        `SELECT device_id,stream,greatest(start_at,$4) AS start_at,least(end_at,$3) AS end_at,app,domain,afk
    FROM digital_activity.intervals WHERE user_id=$1 AND hour_start>=$2 AND hour_start<$3 AND start_at<$3 AND end_at>$4
    ORDER BY start_at,device_id,stream LIMIT 150001`,
        [...args, new Date(first)],
      )
    ).rows;
    if (rows.length > 20000 || intervals.length > 150000)
      throw new HttpError(409, "Choose a smaller export range.");
    return {
      devices: await devices(user),
      settings: await settings(user),
      rules: await rules(user),
      partitions: rows,
      intervals,
    };
  });
}
