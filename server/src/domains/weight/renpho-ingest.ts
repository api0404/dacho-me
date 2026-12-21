import { createHash, randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import { accountTimezone } from "../../shared/account-calendar.js";
import { calendarFor } from "../../shared/calendar.js";
import { defaultFields } from "./repository.js";
import type { RenphoReading } from "../../integrations/providers/renpho.js";
import { ProviderFailure } from "../../integrations/runtime/registry.js";

// Separate scale-derived estimates from manually measured circumference data.
const definitions = {
  bmi: ["RENPHO BMI", ""],
  bodyfat: ["RENPHO Body fat (%)", "%"],
  water: ["RENPHO Body water (%)", "%"],
  muscle: ["RENPHO Skeletal muscle (%)", "%"],
  bmr: ["RENPHO BMR (kcal/day)", "kcal/day"],
  visfat: ["RENPHO Visceral fat level", "level"],
  subfat: ["RENPHO Subcutaneous fat (%)", "%"],
  protein: ["RENPHO Protein (%)", "%"],
  bodyage: ["RENPHO Body age (years)", "years"],
  fatFreeWeight: ["RENPHO Fat-free mass (kg)", "kg"],
} as const;
const digest = (value: unknown) =>
  createHash("sha256").update(JSON.stringify(value)).digest("hex");
export async function saveRenphoReadings(
  client: PoolClient,
  user: string,
  account: string,
  readings: RenphoReading[],
) {
  const timezone = await accountTimezone(user, client),
    calendar = calendarFor(timezone);
  let weights = 0,
    composition = 0,
    duplicates = 0;
  // No network access here: this function is called inside the fenced run commit.
  for (const reading of readings) {
    const at = new Date(reading.at);
    if (!Number.isFinite(at.getTime()) || at.getTime() > Date.now() + 300000)
      throw new ProviderFailure("invalid_response");
    const day = calendar.dayAt(at.getTime());
    const key = digest([user, account, at.toISOString(), reading.id]);
    // Receipt persists if a user later deletes or edits the imported record.
    const receipt = await client.query(
      "INSERT INTO core.write_receipts(user_id,operation,request_id,fingerprint) VALUES($1,'renpho-reading',$2,$2) ON CONFLICT DO NOTHING",
      [user, key],
    );
    if (!receipt.rowCount) {
      duplicates++;
      continue;
    }
    const same = await client.query(
      "SELECT 1 FROM body.weight_entries WHERE user_id=$1 AND measured_at=$2 AND kg=$3 LIMIT 1",
      [user, at, reading.kg],
    );
    if (!same.rowCount) {
      await client.query(
        "INSERT INTO body.weight_entries(user_id,id,day,measured_at,recorded_at,updated_at,kg,source,body_fat_pct,scale,revision,timezone) VALUES($1,$2,$3,$4,now(),now(),$5,'RENPHO',$6,'RENPHO Health',$7,$8)",
        [
          user,
          "renpho:" + key,
          day,
          at,
          reading.kg,
          reading.metrics.bodyfat ?? null,
          randomUUID(),
          timezone,
        ],
      );
      weights++;
    }
    const values = Object.entries(definitions).flatMap(
      ([metric, [name, unit]], position) => {
        const value = reading.metrics[metric as keyof typeof reading.metrics];
        return value === undefined || value <= 0
          ? []
          : [{ name, unit, value, position }];
      },
    );
    if (!values.length) continue;
    await client.query(
      "INSERT INTO body.measurement_fields(user_id,original_field_name,unit,position) SELECT $1,name,'cm',position - 1 FROM unnest($2::text[]) WITH ORDINALITY AS defaults(name,position) WHERE NOT EXISTS (SELECT 1 FROM body.measurement_fields WHERE user_id=$1) ON CONFLICT(user_id,original_field_name) DO NOTHING",
      [user, defaultFields],
    );
    const id = "renpho:" + key;
    await client.query(
      "INSERT INTO body.measurement_sessions(user_id,id,day,measured_at,recorded_at,updated_at,notes,revision,timezone) VALUES($1,$2,$3,$4,now(),now(),'RENPHO scale estimates (not manual anthropometry).',$5,$6)",
      [user, id, day, at, randomUUID(), timezone],
    );
    for (const v of values) {
      await client.query(
        "INSERT INTO body.measurement_fields(user_id,original_field_name,unit,position) VALUES($1,$2,$3,$4) ON CONFLICT(user_id,original_field_name) DO NOTHING",
        [user, v.name, v.unit, 20000 + v.position],
      );
      await client.query(
        "INSERT INTO body.measurement_values(user_id,session_id,field_id,value) SELECT $1,$2,id,$4 FROM body.measurement_fields WHERE user_id=$1 AND original_field_name=$3",
        [user, id, v.name, v.value],
      );
    }
    composition++;
  }
  return { weights, composition, duplicates };
}
