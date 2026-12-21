import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { activeMcpUser } from "../integrations/oauth.js";
import {
  bindingsSchema,
  bindingsCovered,
  stableJson,
  validateBindings,
  type Binding,
} from "./bindings.js";
import { widgetDefinition, widgetName, assertWidgetAdmin } from "./studio.js";

const digest = (value: string) =>
  createHash("sha256").update(value).digest("hex");
export const deviceTokenPattern = /^dw2_[a-f0-9]{64}$/;
export const pairingPath = "/widgets/v2/pair";
export const grantInput = z.strictObject({
  widget: widgetName,
  bindings: bindingsSchema,
  development: z.boolean(),
});
export const deviceInput = z.strictObject({
  label: z.string().trim().min(1).max(80),
  grants: z
    .array(grantInput)
    .min(1)
    .max(32)
    .refine(
      (items) =>
        new Set(items.map((item) => item.widget)).size === items.length,
    ),
  confirm: z.literal(true),
});
type Grant = z.infer<typeof grantInput>;
type DeviceRow = {
  id: string;
  user_id: string;
  paired_at: Date | null;
  expires_at: Date | null;
  pair_expires_at: Date;
  revoked_at: Date | null;
};
type StoredGrant = {
  widget: string;
  approvedBindings: Binding[];
  development: boolean;
};
const deviceFields =
  'id,label,created_at AS "createdAt",paired_at AS "pairedAt",pair_expires_at AS "pairExpiresAt",expires_at AS "expiresAt",revoked_at AS "revokedAt"';
const active =
  "(revoked_at IS NULL AND ((paired_at IS NULL AND pair_expires_at>now()) OR coalesce(expires_at>now(),false)))";
async function requireActive(user: string) {
  if (!(await activeMcpUser(user)))
    throw new HttpError(403, "Widget account unavailable.");
}
async function checkGrant(user: string, grant: Grant) {
  const def = await widgetDefinition(user, grant.widget);
  if (stableJson(def.configuration.bindings) !== stableJson(grant.bindings))
    throw new HttpError(
      409,
      "Widget bindings changed. Review the current configuration.",
    );
  if (grant.development) await assertWidgetAdmin(user);
  else if (!def.builtIn)
    throw new HttpError(400, "Custom widgets require development access.");
  await validateBindings(user, def.configuration.bindings);
}
async function writeGrant(device: string, grant: Grant) {
  await postgresConnection().query(
    `INSERT INTO identity.widget_device_grants(device_id,widget,approved_bindings,development_enabled)
    VALUES($1,$2,$3,$4) ON CONFLICT(device_id,widget) DO UPDATE SET approved_bindings=excluded.approved_bindings,development_enabled=excluded.development_enabled`,
    [device, grant.widget, JSON.stringify(grant.bindings), grant.development],
  );
}
export async function listDevices(user: string) {
  const { rows } = await postgresConnection().query<{ id: string }>(
    `SELECT ${deviceFields} FROM identity.widget_devices WHERE user_id=$1
    AND (${active} OR id IN (SELECT id FROM identity.widget_devices WHERE user_id=$1 AND NOT ${active} ORDER BY created_at DESC LIMIT 100))
    ORDER BY ${active} DESC,created_at DESC`,
    [user],
  );
  const grants = (
    await postgresConnection().query<StoredGrant & { deviceId: string }>(
      `SELECT g.device_id AS "deviceId",g.widget,g.approved_bindings AS "approvedBindings",g.development_enabled AS development
    FROM identity.widget_device_grants g JOIN identity.widget_devices d ON d.id=g.device_id WHERE d.user_id=$1 AND d.id=ANY($2::uuid[]) ORDER BY g.widget`,
      [user, rows.map((row) => row.id)],
    )
  ).rows;
  return rows.map((row) => ({
    ...row,
    grants: grants
      .filter((g) => g.deviceId === row.id)
      .map(({ deviceId: _, ...grant }) => grant),
  }));
}
export async function createPairing(
  user: string,
  input: z.infer<typeof deviceInput>,
) {
  return inTransaction(postgresPool(), async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      "widget-devices:" + user,
    ]);
    await requireActive(user);
    for (const grant of input.grants) await checkGrant(user, grant);
    const {
      rows: [count],
    } = await db.query<{ count: number }>(
      `SELECT count(*)::int AS count FROM identity.widget_devices WHERE user_id=$1 AND ${active}`,
      [user],
    );
    if (count.count >= 20)
      throw new HttpError(
        409,
        "Device limit reached. Revoke an unused device.",
      );
    const code = randomBytes(10).toString("hex");
    const {
      rows: [device],
    } = await db.query<{ id: string; pairExpiresAt: Date }>(
      `INSERT INTO identity.widget_devices(user_id,label,pair_digest) VALUES($1,$2,$3) RETURNING id,pair_expires_at AS "pairExpiresAt"`,
      [user, input.label, digest(code)],
    );
    for (const grant of input.grants) await writeGrant(device.id, grant);
    return { device, code };
  });
}
export async function redeemPairing(code: string) {
  return inTransaction(postgresPool(), async (db) => {
    const {
      rows: [device],
    } = await db.query<DeviceRow>(
      "SELECT id,user_id FROM identity.widget_devices WHERE pair_digest=$1 AND pair_expires_at>now() AND paired_at IS NULL AND revoked_at IS NULL FOR UPDATE",
      [digest(code)],
    );
    if (!device) throw new HttpError(401, "Invalid or expired pairing code.");
    await requireActive(device.user_id);
    const token = "dw2_" + randomBytes(32).toString("hex");
    await db.query(
      "UPDATE identity.widget_devices SET token_digest=$2,pair_digest=NULL,paired_at=now(),expires_at=now()+interval '90 days' WHERE id=$1",
      [device.id, digest(token)],
    );
    return { token };
  });
}
async function ownedDevice(user: string, id: string) {
  await requireActive(user);
  const {
    rows: [device],
  } = await postgresConnection().query<DeviceRow>(
    `SELECT id FROM identity.widget_devices WHERE id=$1 AND user_id=$2 AND ${active} FOR UPDATE`,
    [id, user],
  );
  if (!device) throw new HttpError(404, "Active widget device not found.");
}
export async function approveDeviceGrant(
  user: string,
  id: string,
  grant: Grant,
) {
  return inTransaction(postgresPool(), async (db) => {
    await ownedDevice(user, id);
    await checkGrant(user, grant);
    const {
      rows: [count],
    } = await db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM identity.widget_device_grants WHERE device_id=$1 AND widget<>$2",
      [id, grant.widget],
    );
    if (count.count >= 32)
      throw new HttpError(409, "Widget grant limit reached.");
    await writeGrant(id, grant);
    return { updated: true };
  });
}
export async function removeDeviceGrant(
  user: string,
  id: string,
  widget: string,
) {
  return inTransaction(postgresPool(), async (db) => {
    await ownedDevice(user, id);
    await db.query(
      "DELETE FROM identity.widget_device_grants WHERE device_id=$1 AND widget=$2",
      [id, widget],
    );
  });
}
export async function revokeDevice(user: string, id: string) {
  const result = await postgresConnection().query(
    "UPDATE identity.widget_devices SET revoked_at=coalesce(revoked_at,now()),pair_digest=NULL WHERE id=$1 AND user_id=$2",
    [id, user],
  );
  if (!result.rowCount) throw new HttpError(404, "Widget device not found.");
}
async function authenticatedDevice(header: string | undefined) {
  const token = header?.startsWith("Bearer ") ? header.slice(7) : "";
  if (!deviceTokenPattern.test(token))
    throw new HttpError(401, "Invalid device credential.");
  const {
    rows: [device],
  } = await postgresConnection().query<DeviceRow>(
    "SELECT id,user_id FROM identity.widget_devices WHERE token_digest=$1 AND revoked_at IS NULL AND expires_at>now()",
    [digest(token)],
  );
  if (!device)
    throw new HttpError(401, "Invalid or expired device credential.");
  await requireActive(device.user_id);
  return device;
}
export async function deviceWidgets(header: string | undefined) {
  const device = await authenticatedDevice(header);
  const { rows } = await postgresConnection().query<{ widget: string }>(
    "SELECT widget FROM identity.widget_device_grants WHERE device_id=$1 ORDER BY widget",
    [device.id],
  );
  return { widgets: rows.map((row) => row.widget) };
}
export async function authorizePairedWidget(
  header: string | undefined,
  widget: string,
  development = false,
) {
  const device = await authenticatedDevice(header);
  const {
    rows: [grant],
  } = await postgresConnection().query<StoredGrant>(
    'SELECT widget,approved_bindings AS "approvedBindings",development_enabled AS development FROM identity.widget_device_grants WHERE device_id=$1 AND widget=$2',
    [device.id, widget],
  );
  if (!grant || (development && !grant.development))
    throw new HttpError(403, "Widget access unavailable.");
  const def = await widgetDefinition(device.user_id, widget);
  if (
    !bindingsCovered(
      def.configuration.bindings,
      bindingsSchema.parse(grant.approvedBindings),
    )
  )
    throw new HttpError(
      403,
      "Widget bindings changed. Approve access in Settings.",
    );
  await validateBindings(device.user_id, def.configuration.bindings);
  if (grant.development) await assertWidgetAdmin(device.user_id);
  else if (!def.builtIn)
    throw new HttpError(403, "Custom widget development access required.");
  // Active devices renew at most daily, bounded by one year from explicit pairing.
  await postgresConnection().query(
    `UPDATE identity.widget_devices SET expires_at=least(paired_at+interval '365 days',now()+interval '90 days')
    WHERE id=$1 AND revoked_at IS NULL AND expires_at>now()
      AND expires_at<least(paired_at+interval '365 days',now()+interval '89 days')`,
    [device.id],
  );
  return {
    user: device.user_id,
    definition: def,
    development: grant.development,
  };
}
