import { z } from "zod";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { withAccountWrite } from "./account-deletion.js";

export const deviceId = z.uuid();
export const deviceKind = z.enum(["desktop", "mobile"]);
export const deviceLabel = z.string().trim().min(1).max(80);
const time = z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/);
const widgetType = z.enum([
  "nutrition",
  "remaining",
  "meals",
  "consistency",
  "quick-food",
  "weight",
  "weight-velocity",
  "measurements",
  "activity",
  "sleep",
  "training",
  "gym",
  "headcount",
  "next-workout",
  "strength",
  "adherence",
  "current-place",
  "mobility",
  "place-time",
  "screen-time",
  "activity-breakdown",
  "current-session",
  "top-apps",
  "journal-quick",
  "journal-prompts",
  "journal-history",
  "insight",
  "saved-metric",
  "coverage",
  "goals",
  "milestones",
  "weeks",
  "timeline",
]);
const repeatable = new Set<string>([
  "measurements",
  "strength",
  "saved-metric",
]);
const context = z
  .strictObject({
    zoneId: z.string().min(1).max(100).optional(),
    start: time.optional(),
    end: time.optional(),
    weekdays: z.array(z.number().int().min(0).max(6)).max(7).optional(),
    condition: z
      .enum([
        "weight-missing",
        "intake-gap",
        "workout-recent",
        "insight-available",
        "desktop-sync-overdue",
        "sleep-check",
      ])
      .optional(),
    threshold: z.number().positive().max(20000).optional(),
  })
  .refine(
    (value) =>
      !!value.start === !!value.end &&
      (value.threshold === undefined ||
        (!!value.condition &&
          value.threshold <= (value.condition === "intake-gap" ? 20000 : 168))),
    "Invalid visibility window or threshold.",
  );
/** Foods in Quick add: the most logged ones, or a fixed list in its order. */
const quickFood = z
  .strictObject({
    source: z.enum(["most-logged", "fixed"]),
    count: z.number().int().min(1).max(12).optional(),
    foodIds: z.array(z.uuid()).max(12).optional(),
  })
  .refine(
    ({ foodIds }) => !foodIds || new Set(foodIds).size === foodIds.length,
    "Each food can be listed once.",
  );
export const homeLayout = z
  .array(
    z.strictObject({
      id: z.string().min(1).max(100),
      type: widgetType,
      label: z.string().min(1).max(100),
      width: z.enum(["full", "half"]),
      visible: z.boolean(),
      context: context.optional(),
      pinWhenActive: z.boolean().optional(),
      studioId: z
        .number()
        .int()
        .positive()
        .max(Number.MAX_SAFE_INTEGER)
        .optional(),
      selection: z.string().max(512).optional(),
      quickFood: quickFood.optional(),
    }),
  )
  .max(80)
  .refine((cards) => {
    const ids = new Set<string>(),
      types = new Set<string>();
    for (const card of cards) {
      if (
        ids.has(card.id) ||
        (!repeatable.has(card.type) &&
          (types.has(card.type) || card.id !== card.type)) ||
        (widgetType.safeParse(card.id).success && card.id !== card.type)
      )
        return false;
      ids.add(card.id);
      types.add(card.type);
    }
    return true;
  }, "Duplicate or invalid widget identity.");
export const profileInput = z.strictObject({
  expectedRevision: z.uuid().nullable(),
  label: deviceLabel.optional(),
  kind: deviceKind.optional(),
  layout: homeLayout.optional(),
});
type Layout = z.infer<typeof homeLayout>;
type Profile = {
  id: string;
  label: string;
  kind: z.infer<typeof deviceKind>;
  layout: Layout;
  revision: string;
  createdAt: Date;
  updatedAt: Date;
};
const fields =
  'device_id AS id,label,kind,layout,revision,created_at AS "createdAt",updated_at AS "updatedAt"';
export async function workspaceDevice(user: string, id: string) {
  const { rows } = await postgresConnection().query<Profile>(
    "SELECT " +
      fields +
      " FROM identity.workspace_devices WHERE user_id=$1 AND device_id=$2",
    [user, id],
  );
  return { device: rows[0] ?? null };
}
export async function listWorkspaceDevices(user: string) {
  const { rows } = await postgresConnection().query<Omit<Profile, "layout">>(
    'SELECT device_id AS id,label,kind,revision,created_at AS "createdAt",updated_at AS "updatedAt" FROM identity.workspace_devices WHERE user_id=$1 ORDER BY kind,label,device_id',
    [user],
  );
  return { devices: rows };
}
export async function saveWorkspaceDevice(
  user: string,
  id: string,
  input: z.infer<typeof profileInput>,
) {
  return withAccountWrite(user, () =>
    inTransaction(postgresPool(), async (db) => {
      await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
        "workspace-devices:" + user,
      ]);
      const { device: previous } = await workspaceDevice(user, id);
      if ((previous?.revision ?? null) !== input.expectedRevision)
        throw new HttpError(
          409,
          "Device profile changed. Read the current revision before saving.",
        );
      if (!previous) {
        if (!input.label || !input.kind || !input.layout)
          throw new HttpError(
            400,
            "A new device needs a label, kind and layout.",
          );
        const count = await db.query<{ count: number }>(
          "SELECT count(*)::int AS count FROM identity.workspace_devices WHERE user_id=$1",
          [user],
        );
        if ((count.rows[0]?.count ?? 0) >= 50)
          throw new HttpError(409, "Workspace device limit reached.");
        await db.query(
          "INSERT INTO identity.workspace_devices(user_id,device_id,label,kind,layout) VALUES($1,$2,$3,$4,$5::jsonb)",
          [user, id, input.label, input.kind, JSON.stringify(input.layout)],
        );
      } else {
        if (input.kind && input.kind !== previous.kind)
          throw new HttpError(400, "Device kind cannot change.");
        const label = input.label ?? previous.label,
          layout = input.layout ?? previous.layout;
        await db.query(
          "UPDATE identity.workspace_devices SET label=$3,layout=$4::jsonb,revision=gen_random_uuid(),updated_at=now() WHERE user_id=$1 AND device_id=$2",
          [user, id, label, JSON.stringify(layout)],
        );
      }
      return workspaceDevice(user, id);
    }),
  );
}
