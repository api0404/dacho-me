import { createHash, randomBytes } from "node:crypto";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { activeMcpUser } from "../integrations/oauth.js";
import {
  bindingsSchema,
  bindingsCovered,
  stableJson,
  validateBindings,
  type Binding,
} from "./bindings.js";
import { widgetDefinition } from "./studio.js";
import { authorizePairedWidget } from "./devices.js";
const digest = (token: string) =>
  createHash("sha256").update(token).digest("hex");
export const widgetTokenPattern = /^dw1_[a-f0-9]{64}$/;
export function parseWidgetBearer(header: string | undefined) {
  const match = /^Bearer (dw1_[a-f0-9]{64})$/.exec(header ?? "");
  if (!match) throw new HttpError(401, "Invalid widget credential.");
  return match[1];
}
const fields =
  'id,label,widget,approved_bindings AS "approvedBindings",created_at AS "createdAt",expires_at AS "expiresAt",revoked_at AS "revokedAt",development_enabled AS "developmentEnabled"';
const activeTokenLimit = 100;
export async function listWidgetTokens(user: string) {
  // Active devices must remain visible and revocable even on legacy accounts above the quota.
  return (
    await postgresConnection().query(
      "SELECT " +
        fields +
        " FROM identity.widget_tokens WHERE user_id=$1 AND ((revoked_at IS NULL AND expires_at>now()) OR id IN (SELECT id FROM identity.widget_tokens WHERE user_id=$1 AND (revoked_at IS NOT NULL OR expires_at<=now()) ORDER BY created_at DESC,id DESC LIMIT 100)) ORDER BY (revoked_at IS NULL AND expires_at>now()) DESC,created_at DESC,id DESC",
      [user],
    )
  ).rows;
}
function confirmBindings(current: Binding[], expected: Binding[]) {
  if (stableJson(current) !== stableJson(expected))
    throw new HttpError(
      409,
      "Widget bindings changed. Reload and review them before approving.",
    );
}
export async function createWidgetToken(
  user: string,
  label: string,
  widget: string,
  expected: Binding[],
) {
  return inTransaction(postgresPool(), async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtextextended($1,0))", [
      "widget-tokens:" + user,
    ]);
    if (!(await activeMcpUser(user)))
      throw new HttpError(403, "Widget account unavailable.");
    const def = await widgetDefinition(user, widget);
    confirmBindings(def.configuration.bindings, expected);
    await validateBindings(user, def.configuration.bindings);
    const {
      rows: [count],
    } = await db.query<{ count: number }>(
      "SELECT count(*)::int AS count FROM identity.widget_tokens WHERE user_id=$1 AND revoked_at IS NULL AND expires_at>now()",
      [user],
    );
    if (count.count >= activeTokenLimit)
      throw new HttpError(
        409,
        "Active widget credential limit reached. Revoke an unused device first.",
      );
    const token = "dw1_" + randomBytes(32).toString("hex");
    const {
      rows: [credential],
    } = await db.query(
      "INSERT INTO identity.widget_tokens(user_id,label,widget,digest,approved_bindings) VALUES($1,$2,$3,$4,$5) RETURNING " +
        fields,
      [
        user,
        label,
        widget,
        digest(token),
        JSON.stringify(def.configuration.bindings),
      ],
    );
    return { credential, token };
  });
}
export async function revokeWidgetToken(user: string, id: string) {
  const result = await postgresConnection().query(
    "UPDATE identity.widget_tokens SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=$1 AND id=$2",
    [user, id],
  );
  if (!result.rowCount)
    throw new HttpError(404, "Widget credential not found.");
}
export async function approveWidgetTokenBindings(
  user: string,
  id: string,
  expected: Binding[],
) {
  if (!(await activeMcpUser(user)))
    throw new HttpError(403, "Widget account unavailable.");
  const {
    rows: [record],
  } = await postgresConnection().query<{ widget: string }>(
    "SELECT widget FROM identity.widget_tokens WHERE user_id=$1 AND id=$2 AND revoked_at IS NULL AND expires_at>now()",
    [user, id],
  );
  if (!record) throw new HttpError(404, "Active widget credential not found.");
  const def = await widgetDefinition(user, record.widget);
  confirmBindings(def.configuration.bindings, expected);
  await validateBindings(user, def.configuration.bindings);
  const {
    rows: [credential],
  } = await postgresConnection().query(
    "UPDATE identity.widget_tokens SET approved_bindings=$3 WHERE user_id=$1 AND id=$2 AND revoked_at IS NULL AND expires_at>now() RETURNING " +
      fields,
    [user, id, JSON.stringify(def.configuration.bindings)],
  );
  if (!credential)
    throw new HttpError(404, "Active widget credential not found.");
  return { credential };
}
export async function authorizeWidget(
  header: string | undefined,
  widget: string,
  development = false,
) {
  if (header?.startsWith("Bearer dw2_"))
    return authorizePairedWidget(header, widget, development);
  const token = parseWidgetBearer(header);
  const {
    rows: [record],
  } = await postgresConnection().query<{
    user_id: string;
    widget: string;
    approved_bindings: Binding[];
    development_enabled: boolean;
  }>(
    "SELECT user_id,widget,approved_bindings,development_enabled FROM identity.widget_tokens WHERE digest=$1 AND revoked_at IS NULL AND expires_at>now()",
    [digest(token)],
  );
  if (!record)
    throw new HttpError(401, "Invalid or expired widget credential.");
  if (record.widget !== widget || (development && !record.development_enabled))
    throw new HttpError(403, "Widget access unavailable.");
  if (!(await activeMcpUser(record.user_id)))
    throw new HttpError(403, "Widget account unavailable.");
  const def = await widgetDefinition(record.user_id, widget);
  if (
    !bindingsCovered(
      def.configuration.bindings,
      bindingsSchema.parse(record.approved_bindings),
    )
  )
    throw new HttpError(
      403,
      "Widget bindings changed. Approve the new data access for this device.",
    );
  await validateBindings(record.user_id, def.configuration.bindings);
  return { user: record.user_id, definition: def };
}
