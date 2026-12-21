import { accountTimezone } from "../../shared/account-calendar.js";
import { randomUUID } from "node:crypto";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { modulesFor } from "../identity/modules.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import {
  checkRating,
  normalizeReference,
  normalizeZone,
  validateEffective,
  type EntryInput,
  type MetricInput,
  type Reference,
  type ListInput,
  type RuleInput,
} from "./model.js";
import { withAccountWrite } from "../identity/account-deletion.js";
import { recordsChanged } from "../../shared/record-events.js";

const db = postgresConnection;
const metricColumns =
  'id,name,meaning,unit,minimum,maximum,step,low_anchor AS "lowAnchor",high_anchor AS "highAnchor",archived,revision';
type Metric = {
  id: string;
  name: string;
  meaning: string;
  unit: string;
  minimum: number;
  maximum: number;
  step: number;
  lowAnchor: string;
  highAnchor: string;
  archived: boolean;
  revision: string;
};
type EntryRow = {
  id: string;
  title: string;
  body: string;
  effectiveDay: string;
  effectiveAt: Date | null;
  timezone: string;
  createdAt: Date;
  updatedAt: Date;
  revision: string;
};
const entryColumns =
  'id,title,body,effective_day::text AS "effectiveDay",effective_at AS "effectiveAt",timezone,created_at AS "createdAt",updated_at AS "updatedAt",revision';
type Prompt = {
  id: string;
  ruleId: string;
  kind: Reference["kind"];
  target: string;
  timezone: string;
  subjectDay: string;
  scheduledAt: Date;
  label: string;
  prompt: string;
  metricIds: string[];
  status: string;
  entryId: string | null;
};
const promptColumns =
  'id,rule_id AS "ruleId",kind,target,timezone,subject_day::text AS "subjectDay",scheduled_at AS "scheduledAt",label,prompt,metric_ids AS "metricIds",status,entry_id AS "entryId"';
const ruleColumns =
  'id,label,prompt,trigger,timezone,local_time AS "localTime",weekdays,metric_ids AS "metricIds",enabled,revision';
async function requireJournal(user: string, lock = false) {
  if (lock) {
    const row = await db().query(
      'SELECT 1 FROM identity."user" WHERE id=$1 AND (NOT coalesce(banned,false) OR "banExpires"<now()) FOR SHARE',
      [user],
    );
    if (!row.rowCount)
      throw new HttpError(403, "Journal access is not available.");
    await db().query(
      "SELECT 1 FROM identity.user_modules WHERE user_id=$1 FOR SHARE",
      [user],
    );
  }
  const grants = await modulesFor(user);
  if (!grants.journal)
    throw new HttpError(403, "Journal access is not enabled.");
  return grants;
}
async function mutate<T>(
  user: string,
  operation: string,
  input: { requestId: string },
  save: () => Promise<T>,
) {
  return withAccountWrite(user, async () => {
    const result = await inTransaction(postgresPool(), async () => {
      await requireJournal(user, true);
      // One lock per account serializes Journal edits and prompt resolution.
      await db().query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        "journal:" + user,
      ]);
      return postgresWriteReceipt(
        user,
        "journal-" + operation,
        input.requestId,
        input,
        save,
      );
    });
    recordsChanged(user);
    return result;
  });
}
async function resolveReference(user: string, ref: Reference) {
  const grants = await modulesFor(user);
  if (ref.kind === "workout") {
    if (!grants.boostcamp)
      return { available: false, label: "Workout unavailable" };
    const row = (
      await db().query<{ title: string; day: string | null }>(
        "SELECT title,day::text FROM training.sessions WHERE user_id=$1 AND id=$2",
        [user, ref.target],
      )
    ).rows[0];
    return row
      ? {
          available: true,
          label: [row.title || "Workout", row.day].filter(Boolean).join(" · "),
          url:
            "/training?session=" + encodeURIComponent(ref.target) + "#sessions",
        }
      : { available: false, label: "Workout unavailable" };
  }
  if (ref.kind === "nutrition_day") {
    if (!grants.nutrition)
      return { available: false, label: "Nutrition day unavailable" };
    const row = await db().query(
      "SELECT 1 FROM nutrition.days WHERE user_id=$1 AND day=$2",
      [user, ref.target],
    );
    return row.rowCount
      ? {
          available: true,
          label: "Nutrition · " + ref.target,
          url: "/nutrition?date=" + encodeURIComponent(ref.target),
        }
      : { available: false, label: "Nutrition day unavailable" };
  }
  return { available: true, label: ref.target };
}
async function hydrate(user: string, row: EntryRow) {
  const [refs, values] = await Promise.all([
    db().query<Reference>(
      "SELECT kind,target,timezone FROM journal.references WHERE user_id=$1 AND entry_id=$2 ORDER BY kind,target,timezone",
      [user, row.id],
    ),
    db().query<{ metricId: string; value: number; metric: Metric }>(
      "SELECT v.metric_id AS \"metricId\",v.value,to_jsonb(m) - 'user_id' AS metric FROM journal.values v JOIN journal.metrics m ON (v.user_id,v.metric_id)=(m.user_id,m.id) WHERE v.user_id=$1 AND v.entry_id=$2 ORDER BY m.name,m.id",
      [user, row.id],
    ),
  ]);
  return {
    ...row,
    references: await Promise.all(
      refs.rows.map(async (r) => ({
        ...r,
        ...(await resolveReference(user, r)),
      })),
    ),
    values: values.rows,
  };
}
export async function getEntry(user: string, id: string) {
  await requireJournal(user);
  const row = (
    await db().query<EntryRow>(
      "SELECT " +
        entryColumns +
        " FROM journal.entries WHERE user_id=$1 AND id=$2",
      [user, id],
    )
  ).rows[0];
  if (!row) throw new HttpError(404, "Journal entry not found.");
  return hydrate(user, row);
}
export async function listEntries(user: string, input: ListInput) {
  await requireJournal(user);
  if (input.start && input.end && input.start > input.end)
    throw new HttpError(400, "Invalid date range.");
  const params: unknown[] = [
    user,
    input.start ?? null,
    input.end ?? null,
    input.query ?? null,
    input.kind ?? null,
    input.target ?? null,
    input.metricId ?? null,
    input.limit + 1,
    input.offset,
  ];
  const result = await db().query<EntryRow>(
    "SELECT " +
      entryColumns +
      " FROM journal.entries e WHERE user_id=$1 AND ($2::date IS NULL OR effective_day >= $2) AND ($3::date IS NULL OR effective_day <= $3) AND ($4::text IS NULL OR strpos(lower(title||' '||body),lower($4))>0) AND (($5::text IS NULL AND $6::text IS NULL) OR EXISTS(SELECT 1 FROM journal.references r WHERE r.user_id=e.user_id AND r.entry_id=e.id AND ($5 IS NULL OR r.kind=$5) AND ($6 IS NULL OR r.target=$6))) AND ($7::uuid IS NULL OR EXISTS(SELECT 1 FROM journal.values v WHERE v.user_id=e.user_id AND v.entry_id=e.id AND v.metric_id=$7)) ORDER BY effective_day DESC,created_at DESC,id LIMIT $8 OFFSET $9",
    params,
  );
  return {
    items: await Promise.all(
      result.rows.slice(0, input.limit).map((row) => hydrate(user, row)),
    ),
    nextOffset:
      result.rows.length > input.limit ? input.offset + input.limit : null,
  };
}
export async function referenceOptions(user: string) {
  const grants = await requireJournal(user);
  const [workouts, nutritionDays] = await Promise.all([
    grants.boostcamp
      ? db()
          .query<{ id: string; label: string; day: string | null }>(
            "SELECT id,concat_ws(' · ',nullif(title,''),day::text) AS label,day::text AS day FROM training.sessions WHERE user_id=$1 ORDER BY day DESC NULLS LAST,completed_at DESC NULLS LAST,id LIMIT 100",
            [user],
          )
          .then((result) => result.rows)
      : [],
    grants.nutrition
      ? db()
          .query<{ day: string }>(
            "SELECT day::text FROM nutrition.days WHERE user_id=$1 ORDER BY day DESC LIMIT 100",
            [user],
          )
          .then((result) => result.rows.map((row) => row.day))
      : [],
  ]);
  return { workouts, nutritionDays };
}
export async function listMetrics(user: string) {
  await requireJournal(user);
  return {
    metrics: (
      await db().query<Metric>(
        "SELECT " +
          metricColumns +
          " FROM journal.metrics WHERE user_id=$1 ORDER BY archived,name,id",
        [user],
      )
    ).rows,
    defaults: (
      await db().query(
        'SELECT kind,metric_id AS "metricId",mode FROM journal.defaults WHERE user_id=$1 ORDER BY kind,metric_id',
        [user],
      )
    ).rows,
  };
}
async function metricFor(user: string, id: string) {
  const row = (
    await db().query<Metric>(
      "SELECT " +
        metricColumns +
        " FROM journal.metrics WHERE user_id=$1 AND id=$2",
      [user, id],
    )
  ).rows[0];
  if (!row) throw new HttpError(404, "Metric not found.");
  return row;
}
export function saveMetric(user: string, input: MetricInput) {
  return mutate(user, "metric", input, async () => {
    const {
      name,
      meaning,
      unit,
      minimum,
      maximum,
      step,
      lowAnchor,
      highAnchor,
      archived,
    } = input;
    if (
      minimum >= maximum ||
      step > maximum - minimum ||
      Boolean(input.id) !== Boolean(input.revision)
    )
      throw new HttpError(400, "Invalid metric scale or revision.");
    const id = input.id ?? randomUUID(),
      revision = randomUUID();
    if (input.id) {
      const old = await metricFor(user, id);
      if (old.revision !== input.revision)
        throw new HttpError(409, "Metric changed. Reload first.");
      if (
        old.meaning !== meaning ||
        old.unit !== unit ||
        old.minimum !== minimum ||
        old.maximum !== maximum ||
        old.step !== step ||
        old.lowAnchor !== lowAnchor ||
        old.highAnchor !== highAnchor
      )
        throw new HttpError(
          409,
          "Scale and meaning are immutable. Create a new metric definition.",
        );
      await db().query(
        "UPDATE journal.metrics SET name=$3,archived=$4,revision=$5 WHERE user_id=$1 AND id=$2",
        [user, id, name, archived, revision],
      );
    } else {
      const count = await db().query<{ count: number }>(
        "SELECT count(*)::int AS count FROM journal.metrics WHERE user_id=$1",
        [user],
      );
      if (count.rows[0].count >= 500)
        throw new HttpError(422, "Metric definition limit reached.");
      await db().query(
        "INSERT INTO journal.metrics(user_id,id,name,meaning,unit,minimum,maximum,step,low_anchor,high_anchor,archived,revision) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)",
        [
          user,
          id,
          name,
          meaning,
          unit,
          minimum,
          maximum,
          step,
          lowAnchor,
          highAnchor,
          archived,
          revision,
        ],
      );
    }
    return { metric: await metricFor(user, id) };
  });
}
async function activeMetrics(user: string, ids: string[]) {
  if (new Set(ids).size !== ids.length)
    throw new HttpError(400, "Duplicate metric definitions.");
  for (const id of ids)
    if ((await metricFor(user, id)).archived)
      throw new HttpError(400, "An archived metric cannot be added.");
}
export function saveDefaults(
  user: string,
  input: {
    requestId: string;
    kind: string;
    items: { metricId: string; mode: string }[];
  },
) {
  return mutate(user, "defaults", input, async () => {
    await activeMetrics(
      user,
      input.items.map((i) => i.metricId),
    );
    await db().query(
      "DELETE FROM journal.defaults WHERE user_id=$1 AND kind=$2",
      [user, input.kind],
    );
    for (const item of input.items)
      await db().query(
        "INSERT INTO journal.defaults(user_id,kind,metric_id,mode) VALUES($1,$2,$3,$4)",
        [user, input.kind, item.metricId, item.mode],
      );
    return listMetrics(user);
  });
}
export function saveEntry(user: string, input: EntryInput) {
  return mutate(user, "entry", input, async () => {
    const previous = input.id ? await getEntry(user, input.id) : null;
    const timezone = validateEffective(
        input,
        previous?.timezone ?? (await accountTimezone(user)),
      ),
      id = input.id ?? randomUUID(),
      revision = randomUUID();
    if (previous && previous.revision !== input.revision)
      throw new HttpError(409, "Entry changed. Reload first.");
    const refs = input.references.map((ref) =>
        normalizeReference(ref, timezone),
      ),
      keys = refs.map((r) => JSON.stringify([r.kind, r.target, r.timezone]));
    if (
      new Set(keys).size !== keys.length ||
      new Set(input.values.map((v) => v.metricId)).size !== input.values.length
    )
      throw new HttpError(400, "Duplicate references or observations.");
    for (const r of refs) {
      if (
        !(await resolveReference(user, r)).available &&
        !previous?.references.some(
          (old) =>
            old.kind === r.kind &&
            old.target === r.target &&
            old.timezone === r.timezone,
        )
      )
        throw new HttpError(404, "Reference unavailable.");
    }
    for (const v of input.values) {
      const metric = await metricFor(user, v.metricId);
      if (
        metric.archived &&
        !previous?.values.some((old) => old.metricId === v.metricId)
      )
        throw new HttpError(400, "An archived metric cannot be added.");
      checkRating(v.value, metric);
    }
    if (input.promptId) {
      const prompt = await pendingPrompt(user, input.promptId);
      if (
        !refs.some(
          (r) =>
            r.kind === prompt.kind &&
            r.target === prompt.target &&
            r.timezone === prompt.timezone,
        )
      )
        throw new HttpError(400, "Keep the reminder's original reference.");
    }
    if (previous)
      await db().query(
        "UPDATE journal.entries SET title=$3,body=$4,effective_day=$5,effective_at=$6,timezone=$7,revision=$8,updated_at=now() WHERE user_id=$1 AND id=$2",
        [
          user,
          id,
          input.title,
          input.body,
          input.effectiveDay,
          input.effectiveAt,
          timezone,
          revision,
        ],
      );
    else
      await db().query(
        "INSERT INTO journal.entries(user_id,id,title,body,effective_day,effective_at,timezone,revision) VALUES($1,$2,$3,$4,$5,$6,$7,$8)",
        [
          user,
          id,
          input.title,
          input.body,
          input.effectiveDay,
          input.effectiveAt,
          timezone,
          revision,
        ],
      );
    await db().query(
      "DELETE FROM journal.references WHERE user_id=$1 AND entry_id=$2",
      [user, id],
    );
    await db().query(
      "DELETE FROM journal.values WHERE user_id=$1 AND entry_id=$2",
      [user, id],
    );
    for (const r of refs)
      await db().query(
        "INSERT INTO journal.references(user_id,entry_id,kind,target,timezone) VALUES($1,$2,$3,$4,$5)",
        [user, id, r.kind, r.target, r.timezone],
      );
    for (const v of input.values)
      await db().query(
        "INSERT INTO journal.values(user_id,entry_id,metric_id,value) VALUES($1,$2,$3,$4)",
        [user, id, v.metricId, v.value],
      );
    if (input.promptId)
      await db().query(
        "UPDATE journal.occurrences SET status='completed',entry_id=$3,resolved_at=now() WHERE user_id=$1 AND id=$2 AND status='pending'",
        [user, input.promptId, id],
      );
    return { entry: await getEntry(user, id) };
  });
}
export function removeEntry(
  user: string,
  input: { requestId: string; id: string; revision: string; confirm: true },
) {
  return mutate(user, "remove", input, async () => {
    const result = await db().query(
      "DELETE FROM journal.entries WHERE user_id=$1 AND id=$2 AND revision=$3",
      [user, input.id, input.revision],
    );
    if (!result.rowCount)
      throw new HttpError(409, "Entry missing or changed. Reload first.");
    return { deleted: true, id: input.id };
  });
}
export async function listRules(user: string) {
  await requireJournal(user);
  return {
    rules: (
      await db().query(
        "SELECT " +
          ruleColumns +
          " FROM journal.rules WHERE user_id=$1 ORDER BY label,id",
        [user],
      )
    ).rows,
  };
}
export function saveRule(user: string, input: RuleInput) {
  return mutate(user, "rule", input, async () => {
    const timezone = normalizeZone(
        input.timezone || (await accountTimezone(user)),
      ),
      id = input.id ?? randomUUID(),
      revision = randomUUID();
    if (
      Boolean(input.id) !== Boolean(input.revision) ||
      new Set(input.weekdays).size !== input.weekdays.length
    )
      throw new HttpError(400, "Invalid reminder revision or weekdays.");
    const grants = await requireJournal(user);
    if (
      input.enabled &&
      ((input.trigger === "workout" && !grants.boostcamp) ||
        (input.trigger === "nutrition_complete" && !grants.nutrition))
    )
      throw new HttpError(403, "The referenced tracker is disabled.");
    if (input.enabled) await activeMetrics(user, input.metricIds);
    else
      for (const metricId of input.metricIds) await metricFor(user, metricId);
    const params = [
      user,
      id,
      input.label,
      input.prompt,
      input.trigger,
      timezone,
      input.localTime,
      input.weekdays,
      input.metricIds,
      input.enabled,
      revision,
    ];
    if (input.id) {
      const result = await db().query(
        "UPDATE journal.rules SET label=$3,prompt=$4,trigger=$5,timezone=$6,local_time=$7,weekdays=$8,metric_ids=$9,enabled=$10,revision=$11,active_since=now() WHERE user_id=$1 AND id=$2 AND revision=$12",
        [...params, input.revision],
      );
      if (!result.rowCount)
        throw new HttpError(409, "Rule missing or changed.");
      if (!input.enabled)
        await db().query(
          "UPDATE journal.occurrences SET status='dismissed',resolved_at=now() WHERE user_id=$1 AND rule_id=$2 AND status='pending'",
          [user, id],
        );
    } else {
      const count = await db().query<{ count: number }>(
        "SELECT count(*)::int AS count FROM journal.rules WHERE user_id=$1",
        [user],
      );
      if (count.rows[0].count >= 50)
        throw new HttpError(422, "Reminder rule limit reached.");
      await db().query(
        "INSERT INTO journal.rules(user_id,id,label,prompt,trigger,timezone,local_time,weekdays,metric_ids,enabled,revision) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)",
        params,
      );
    }
    return listRules(user);
  });
}
async function pendingPrompt(user: string, id: string) {
  const row = (
    await db().query<Prompt>(
      "SELECT " +
        promptColumns +
        " FROM journal.occurrences WHERE user_id=$1 AND id=$2 AND status='pending' AND scheduled_at>now()-interval '30 days' FOR UPDATE",
      [user, id],
    )
  ).rows[0];
  if (!row) throw new HttpError(409, "Prompt is no longer pending.");
  if (!(await resolveReference(user, row)).available)
    throw new HttpError(409, "The prompt's reference is no longer available.");
  return row;
}
export async function listPrompts(user: string) {
  await requireJournal(user);
  const rows = (
    await db().query<Prompt>(
      "SELECT " +
        promptColumns +
        " FROM journal.occurrences WHERE user_id=$1 AND status='pending' AND scheduled_at>now()-interval '30 days' ORDER BY scheduled_at DESC LIMIT 50",
      [user],
    )
  ).rows;
  const items = await Promise.all(
    rows.map(async (row) => ({
      ...row,
      reference: await resolveReference(user, row),
    })),
  );
  return { prompts: items };
}
export function resolvePrompt(
  user: string,
  input: { requestId: string; id: string; action: "dismiss" },
) {
  return mutate(user, "prompt", input, async () => {
    const result = await db().query(
      "UPDATE journal.occurrences SET status='dismissed',resolved_at=now() WHERE user_id=$1 AND id=$2 AND status='pending'",
      [user, input.id],
    );
    if (!result.rowCount)
      throw new HttpError(409, "Prompt is no longer pending.");
    return { dismissed: true, id: input.id };
  });
}
export async function exportJournal(user: string) {
  const tables = [
    "entries",
    "references",
    "metrics",
    "values",
    "defaults",
    "rules",
    "occurrences",
    "domain_events",
  ] as const;
  return Object.fromEntries(
    await Promise.all(
      tables.map(async (table) => [
        table,
        (
          await db().query(
            "SELECT * FROM journal." + table + " WHERE user_id=$1",
            [user],
          )
        ).rows,
      ]),
    ),
  );
}
