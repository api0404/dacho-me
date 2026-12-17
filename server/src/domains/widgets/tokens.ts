import { createHash, randomBytes } from "node:crypto";
import { postgresConnection } from "../../shared/postgres.js";
import { HttpError } from "../../shared/errors.js";
import { modulesFor } from "../identity/modules.js";

export const nutritionScope = "widgets:nutrition" as const;
import { moduleForScope, type WidgetScope } from "./catalog.js";
export type { WidgetScope } from "./catalog.js";
const digest = (token: string) => createHash("sha256").update(token).digest("hex");
export const widgetTokenPattern = /^dw1_[a-f0-9]{64}$/;
export function parseWidgetBearer(header: string | undefined) {
  const match = /^Bearer (dw1_[a-f0-9]{64})$/.exec(header ?? "");
  if (!match) throw new HttpError(401, "Invalid widget credential.");
  return match[1];
}
const fields = 'id, label, scope, created_at AS "createdAt", expires_at AS "expiresAt", revoked_at AS "revokedAt", development_enabled AS "developmentEnabled"';
export async function listWidgetTokens(user: string) {
  const { rows } = await postgresConnection().query(
    "SELECT " + fields + " FROM identity.widget_tokens WHERE user_id=$1 ORDER BY created_at DESC LIMIT 100", [user],
  );
  return rows;
}
export async function createWidgetToken(user: string, label: string, scope: WidgetScope) {
  const token = "dw1_" + randomBytes(32).toString("hex");
  const { rows: [credential] } = await postgresConnection().query(
    "INSERT INTO identity.widget_tokens (user_id,label,scope,digest) VALUES ($1,$2,$3,$4) RETURNING " + fields,
    [user, label, scope, digest(token)],
  );
  return { credential, token };
}
export async function revokeWidgetToken(user: string, id: string) {
  const result = await postgresConnection().query(
    "UPDATE identity.widget_tokens SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=$1 AND id=$2", [user,id],
  );
  if (!result.rowCount) throw new HttpError(404, "Widget credential not found.");
}
export async function authorizeWidget(header: string | undefined, scope: WidgetScope) {
  const token = parseWidgetBearer(header);
  const { rows: [record] } = await postgresConnection().query<{ user_id: string; scope: string }>(
    "SELECT user_id,scope FROM identity.widget_tokens WHERE digest=$1 AND revoked_at IS NULL AND expires_at>now()",
    [digest(token)],
  );
  if (!record) throw new HttpError(401, "Invalid or expired widget credential.");
  if (record.scope !== scope || !(await modulesFor(record.user_id))[moduleForScope(scope)])
    throw new HttpError(403, "Widget access unavailable.");
  return record.user_id;
}

export async function authorizeWidgetDevelopment(header: string | undefined, scope: WidgetScope = nutritionScope) {
  const token = parseWidgetBearer(header);
  const { rows: [record] } = await postgresConnection().query<{ user_id: string; development_enabled: boolean }>(
    "SELECT user_id,development_enabled FROM identity.widget_tokens WHERE digest=$1 AND scope=$2 AND revoked_at IS NULL AND expires_at>now()",
    [digest(token),scope],
  );
  if (!record) throw new HttpError(401,"Invalid or expired widget credential.");
  if (!record.development_enabled) throw new HttpError(403,"Development access is not enabled for this device.");
  return record.user_id;
}
