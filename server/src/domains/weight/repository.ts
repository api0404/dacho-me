import { accountTimezone } from "../../shared/account-calendar.js";
import { createHash, randomUUID } from "node:crypto";
import type { Pool, PoolClient } from "pg";
import { calendarFor } from "../../shared/calendar.js";
import { HttpError } from "../../shared/errors.js";
import { inTransaction, postgresConnection } from "../../shared/postgres.js";
import { dateValue, localTime } from "./date.js";
import { vitalFields, validateVitalValues } from "./measurement-fields.js";

type Stamp = { day: string; time?: string | null };
type WeightInput = Stamp & { kg: number; notes?: string };
type BodyInput = Stamp & {
  values: Record<string, number | null>;
  notes?: string;
};
type FormWeight = {
  id: string;
  revision: string;
  day: string;
  kg: number;
  stamp: string;
  recordedAt: string;
  time: string;
  source: string;
  notes: string;
};
type BodyValue = { field: string; value: number };
type BodyRow = {
  id: string;
  revision: string;
  day: string;
  measuredAt: string;
  time: string;
  recordedAt: string;
  values: BodyValue[];
  notes: string;
};
type WeightRow = {
  id: string;
  revision: string;
  day: string;
  kg: number;
  measured_at: Date | null;
  recorded_at: Date;
  source: string;
  notes: string | null;
  timezone: string;
};
type SessionRow = {
  id: string;
  revision: string;
  day: string;
  measured_at: Date | null;
  recorded_at: Date;
  notes: string;
  timezone: string;
  values: BodyValue[];
};
type Field = { id: string; original_field_name: string; unit: string | null };

// Preserve the original public field names while supplying the complete guided profile.
export const defaultFields = [
  "Height (cm)",
  "Bideltoid width (cm)",
  "Shoulder circumference (cm)",
  "Chest (cm)",
  "Upper arm circumference (cm)",
  "Forearm circumference (cm)",
  "Neck circumference (cm)",
  "Waist (cm)",
  "Hips (cm)",
  "Thigh circumference (cm)",
  "Calf circumference (cm)",
];

function fieldDefinitions(fields: Field[]) {
  const base = fields.length
    ? fields.map((field) => ({
        name: field.original_field_name,
        unit:
          field.unit ??
          field.original_field_name.match(/\(([^)]+)\)$/)?.[1] ??
          "",
      }))
    : defaultFields.map((name) => ({ name, unit: "cm" }));
  return [
    ...base,
    ...vitalFields.filter(
      (field) => !base.some((item) => item.name === field.name),
    ),
  ];
}

async function ensureVitalFields(client: PoolClient, user: string) {
  for (const [index, field] of vitalFields.entries()) {
    await client.query(
      `INSERT INTO body.measurement_fields (user_id,original_field_name,unit,position)
       VALUES ($1,$2,$3,10000+$4) ON CONFLICT (user_id,original_field_name) DO NOTHING`,
      [user, field.name, field.unit, index],
    );
  }
}

const weightColumns =
  "id,revision,day::text,measured_at,recorded_at,kg,source,notes,timezone";
const inputStamp = (input: Stamp, timezone: string) => {
  const raw = dateValue(input.day, input.time, timezone);
  return { raw, instant: raw.length > 10 ? raw : null };
};
/** An entry made today without a time was measured now. An earlier day says nothing about its time. */
const entryInstant = (day: string, instant: string | null, timezone: string) =>
  instant ??
  (day === calendarFor(timezone).dayAt(Date.now())
    ? new Date().toISOString()
    : null);

function weight(row: WeightRow): FormWeight {
  return {
    id: row.id,
    revision: row.revision,
    day: row.day,
    kg: row.kg,
    stamp: row.measured_at?.toISOString() ?? row.day,
    recordedAt: row.recorded_at.toISOString(),
    time: row.measured_at ? localTime(row.measured_at, row.timezone) : "",
    source: row.source,
    notes: row.notes ?? "",
  };
}

const orderedValues = (values: BodyInput["values"]) =>
  Object.entries(values).sort(([a], [b]) => a.localeCompare(b));

async function booked<T>(
  client: PoolClient,
  user: string,
  kind: "weight" | "measurement",
  booking: string,
  validation: unknown,
  create: () => Promise<T>,
): Promise<T> {
  const fingerprint = createHash("sha256")
    .update(JSON.stringify(validation))
    .digest("hex");
  const key = [user, kind, booking, fingerprint];
  const inserted = await client.query(
    `
    INSERT INTO body.write_receipts (user_id,kind,booking_id,fingerprint) VALUES ($1,$2,$3,$4)
    ON CONFLICT (user_id,kind,booking_id) DO NOTHING
  `,
    key,
  );
  if (!inserted.rowCount) {
    const {
      rows: [prior],
    } = await client.query<{ fingerprint: string; response: T }>(
      "SELECT fingerprint,response FROM body.write_receipts WHERE user_id=$1 AND kind=$2 AND booking_id=$3",
      key.slice(0, 3),
    );
    if (prior.fingerprint !== fingerprint)
      throw new HttpError(
        409,
        "This submission was already used with different details.",
      );
    return prior.response;
  }
  const created = await create();
  await client.query(
    "UPDATE body.write_receipts SET response=$5 WHERE user_id=$1 AND kind=$2 AND booking_id=$3 AND fingerprint=$4",
    [...key, JSON.stringify(created)],
  );
  return created;
}

async function bodyRows(
  client: Pool | PoolClient,
  user: string,
  min?: string,
  max?: string,
  id?: string,
): Promise<BodyRow[]> {
  const { rows } = await client.query<SessionRow>(
    `
    SELECT s.id,s.revision,s.day::text,s.measured_at,s.recorded_at,s.notes,s.timezone,
      coalesce(jsonb_agg(jsonb_build_object('field',f.original_field_name,'value',v.value)
        ORDER BY f.position,f.id) FILTER (WHERE f.id IS NOT NULL),'[]'::jsonb) AS values
    FROM body.measurement_sessions s
    LEFT JOIN body.measurement_values v ON (v.user_id,v.session_id)=(s.user_id,s.id)
    LEFT JOIN body.measurement_fields f ON (f.user_id,f.id)=(v.user_id,v.field_id)
    WHERE s.user_id=$1 AND ($2::date IS NULL OR s.day >= $2) AND ($3::date IS NULL OR s.day <= $3)
      AND ($4::text IS NULL OR s.id=$4)
    GROUP BY s.user_id,s.id
    ORDER BY s.day DESC,s.measured_at DESC NULLS LAST,s.recorded_at DESC,s.id
  `,
    [user, min ?? null, max ?? null, id ?? null],
  );
  return rows.map((row) => ({
    id: row.id,
    revision: row.revision,
    day: row.day,
    measuredAt: row.measured_at?.toISOString() ?? row.day,
    time: row.measured_at ? localTime(row.measured_at, row.timezone) : "",
    recordedAt: row.recorded_at.toISOString(),
    notes: row.notes,
    values: row.values,
  }));
}

async function writeValues(
  client: PoolClient,
  user: string,
  session: string,
  values: [string, number | null][],
) {
  const { rows } = await client.query<Field>(
    "SELECT id,original_field_name FROM body.measurement_fields WHERE user_id=$1 AND original_field_name=ANY($2)",
    [user, values.map(([name]) => name)],
  );
  const fields = new Map(rows.map((row) => [row.original_field_name, row.id]));
  if (fields.size !== values.length)
    throw new HttpError(422, "Choose an existing measurement field.");
  for (const [name, value] of values) {
    const key = [user, session, fields.get(name)];
    if (value === null) {
      await client.query(
        "DELETE FROM body.measurement_values WHERE user_id=$1 AND session_id=$2 AND field_id=$3",
        key,
      );
    } else {
      await client.query(
        `
        INSERT INTO body.measurement_values (user_id,session_id,field_id,value) VALUES ($1,$2,$3,$4)
        ON CONFLICT (session_id,field_id) DO UPDATE SET value=excluded.value
      `,
        [...key, value],
      );
    }
  }
  const row = (await bodyRows(client, user, undefined, undefined, session))[0];
  validateVitalValues(row.values);
}

export function bodyRepository(pool: Pool) {
  return {
    async readWeights(user: string, start?: string, end?: string) {
      const { rows } = await postgresConnection(pool).query<WeightRow>(
        `
        SELECT ${weightColumns} FROM body.weight_entries
        WHERE user_id=$1 AND ($2::date IS NULL OR day >= $2) AND ($3::date IS NULL OR day <= $3)
        ORDER BY day,measured_at NULLS FIRST,recorded_at,id
      `,
        [user, start ?? null, end ?? null],
      );
      return rows.map(weight);
    },

    async target(user: string) {
      const { rows } = await postgresConnection(pool).query<{
        fallback_target_kg: number;
      }>("SELECT fallback_target_kg FROM body.settings WHERE user_id=$1", [
        user,
      ]);
      return rows[0]?.fallback_target_kg ?? 85;
    },

    async setTarget(user: string, kg: number) {
      await postgresConnection(pool).query(
        `
        INSERT INTO body.settings (user_id,fallback_target_kg) VALUES ($1,$2)
        ON CONFLICT (user_id) DO UPDATE SET fallback_target_kg=excluded.fallback_target_kg
      `,
        [user, kg],
      );
    },

    async createWeight(
      user: string,
      booking: string,
      input: WeightInput,
      rejectImportedDuplicate = false,
    ) {
      const timezone = await accountTimezone(user, postgresConnection(pool));
      const stamp = inputStamp(input, timezone);
      return inTransaction(pool, (client) =>
        booked(
          client,
          user,
          "weight",
          booking,
          // Without a note the receipt keeps the form earlier releases wrote.
          [stamp.raw, input.kg, ...(input.notes ? [input.notes] : [])],
          async () => {
            if (rejectImportedDuplicate) {
              const duplicate = await client.query(
                `
            SELECT 1 FROM body.weight_entries WHERE user_id=$1 AND day=$2 AND kg=$3 AND source <> 'Manuell'
              AND ($4::timestamptz IS NULL OR measured_at IS NULL OR measured_at=$4)
          `,
                [user, input.day, input.kg, stamp.instant],
              );
              if (duplicate.rowCount)
                throw new HttpError(
                  409,
                  "A matching imported measurement already exists.",
                );
            }
            const {
              rows: [row],
            } = await client.query<WeightRow>(
              `
          INSERT INTO body.weight_entries (user_id,id,day,measured_at,recorded_at,updated_at,kg,source,revision,timezone,notes)
            VALUES ($1,$2,$3,$4,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,$5,'Manuell',$6,$7,$8)
          RETURNING ${weightColumns}
        `,
              [
                user,
                randomUUID(),
                input.day,
                entryInstant(input.day, stamp.instant, timezone),
                input.kg,
                randomUUID(),
                timezone,
                input.notes || null,
              ],
            );
            return weight(row);
          },
        ),
      );
    },

    updateWeight(
      user: string,
      id: string,
      revision: string,
      input: WeightInput,
    ) {
      return inTransaction(pool, async (client) => {
        const {
          rows: [prior],
        } = await client.query<WeightRow>(
          `SELECT ${weightColumns} FROM body.weight_entries WHERE user_id=$1 AND id=$2 FOR UPDATE`,
          [user, id],
        );
        if (!prior) throw new HttpError(404, "Weight measurement not found.");
        if (prior.revision !== revision)
          throw new HttpError(
            409,
            "This measurement changed. Refresh before editing.",
          );
        const unchanged =
          input.day === prior.day &&
          (input.time ?? "") ===
            (prior.measured_at
              ? localTime(prior.measured_at, prior.timezone)
              : "");
        const instant = unchanged
          ? prior.measured_at
          : inputStamp(input, prior.timezone).instant;
        const {
          rows: [row],
        } = await client.query<WeightRow>(
          `
          UPDATE body.weight_entries SET day=$3,measured_at=$4,kg=$5,revision=$6,notes=$7,updated_at=CURRENT_TIMESTAMP
          WHERE user_id=$1 AND id=$2 RETURNING ${weightColumns}
        `,
          [
            user,
            id,
            input.day,
            instant,
            input.kg,
            randomUUID(),
            input.notes === undefined ? prior.notes : input.notes || null,
          ],
        );
        return weight(row);
      });
    },

    async deleteWeight(user: string, id: string, revision: string) {
      const result = await postgresConnection(pool).query(
        "DELETE FROM body.weight_entries WHERE user_id=$1 AND id=$2 AND revision=$3",
        [user, id, revision],
      );
      if (!result.rowCount)
        throw new HttpError(
          409,
          "The measurement could not be removed. Refresh before retrying.",
        );
    },

    async readBody(user: string, start?: string, end?: string) {
      const [fields, rows] = await Promise.all([
        postgresConnection(pool).query<Field>(
          "SELECT id,original_field_name,unit FROM body.measurement_fields WHERE user_id=$1 ORDER BY position,id",
          [user],
        ),
        bodyRows(postgresConnection(pool), user, start, end),
      ]);
      const definitions = fieldDefinitions(fields.rows);
      return {
        fields: definitions.map((field) => field.name),
        fieldDefinitions: definitions,
        notes: true,
        rows,
      };
    },

    async createBody(user: string, booking: string, input: BodyInput) {
      const timezone = await accountTimezone(user, postgresConnection(pool));
      const stamp = inputStamp(input, timezone);
      const values = orderedValues(input.values);
      return inTransaction(pool, (client) =>
        booked(
          client,
          user,
          "measurement",
          booking,
          [stamp.raw, values, input.notes ?? ""],
          async () => {
            const id = randomUUID();
            await client.query(
              `
            INSERT INTO body.measurement_fields (user_id,original_field_name,unit,position)
            SELECT $1,name,'cm',position - 1 FROM unnest($2::text[]) WITH ORDINALITY AS defaults(name,position)
            WHERE NOT EXISTS (SELECT 1 FROM body.measurement_fields WHERE user_id=$1)
            ON CONFLICT (user_id,original_field_name) DO NOTHING
          `,
              [user, defaultFields],
            );
            await ensureVitalFields(client, user);
            await client.query(
              `
            INSERT INTO body.measurement_sessions
              (user_id,id,day,measured_at,recorded_at,updated_at,notes,revision,timezone)
            VALUES ($1,$2,$3,$4,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP,$5,$6,$7)
          `,
              [
                user,
                id,
                input.day,
                entryInstant(input.day, stamp.instant, timezone),
                input.notes ?? "",
                randomUUID(),
                timezone,
              ],
            );
            await writeValues(client, user, id, values);
            return (await bodyRows(client, user, undefined, undefined, id))[0];
          },
        ),
      );
    },

    updateBody(user: string, id: string, revision: string, input: BodyInput) {
      return inTransaction(pool, async (client) => {
        const {
          rows: [previous],
        } = await client.query<{
          revision: string;
          day: string;
          measured_at: Date | null;
          timezone: string;
        }>(
          "SELECT revision,day::text,measured_at,timezone FROM body.measurement_sessions WHERE user_id=$1 AND id=$2 FOR UPDATE",
          [user, id],
        );
        if (!previous) throw new HttpError(404, "Body measurement not found.");
        if (previous.revision !== revision)
          throw new HttpError(
            409,
            "This measurement changed. Refresh before editing.",
          );
        const instant =
          input.day === previous.day &&
          (input.time === undefined ||
            input.time ===
              (previous.measured_at
                ? localTime(previous.measured_at, previous.timezone)
                : ""))
            ? previous.measured_at
            : inputStamp(input, previous.timezone).instant;
        await client.query(
          `
          UPDATE body.measurement_sessions
          SET day=$3,measured_at=$4,notes=coalesce($5,notes),revision=$6,updated_at=CURRENT_TIMESTAMP
          WHERE user_id=$1 AND id=$2
        `,
          [user, id, input.day, instant, input.notes ?? null, randomUUID()],
        );
        await ensureVitalFields(client, user);
        await writeValues(client, user, id, orderedValues(input.values));
        return (await bodyRows(client, user, undefined, undefined, id))[0];
      });
    },

    async deleteBody(user: string, id: string, revision: string) {
      const result = await postgresConnection(pool).query(
        "DELETE FROM body.measurement_sessions WHERE user_id=$1 AND id=$2 AND revision=$3",
        [user, id, revision],
      );
      if (!result.rowCount)
        throw new HttpError(
          409,
          "The measurement could not be removed. Refresh before retrying.",
        );
    },
  };
}
