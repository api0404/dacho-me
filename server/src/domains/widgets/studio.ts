import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import { builtInWidgets, isBuiltIn, widgetCatalog } from "./catalog.js";
import { HttpError } from "../../shared/errors.js";
import { inTransaction, postgresConnection, postgresPool } from "../../shared/postgres.js";

export const widgetName = z.string().max(64).regex(/^(nutrition|gym-occupancy|next-workout|body-weight|custom-[a-z0-9]+(?:-[a-z0-9]+)*)$/);
export const createWidgetInput = z.strictObject({ widget: z.string().max(64).regex(/^custom-[a-z0-9]+(?:-[a-z0-9]+)*$/), name: z.string().trim().min(1).max(80) });
const starterSource = `// @dacho-widget-ui\nconst widget = WidgetUI.state("New widget", "Hello from dacho.me");\nif (config.runsInWidget) Script.setWidget(widget);\nelse await widget.presentSmall();\nScript.complete();\n`;
export type WidgetName = z.infer<typeof widgetName>;
export const sourceInput = z.string().min(1).max(32000);
export const revisionInput = z.uuid().nullable();
export const draftInput = z.strictObject({ widget: widgetName, source: sourceInput, label: z.string().trim().min(1).max(120), expectedRevision: revisionInput });
export const publishInput = z.strictObject({ widget: widgetName, versionId: z.uuid().nullable(), expectedRevision: revisionInput, confirm: z.literal(true) });
export const sha256 = (source: string) => createHash("sha256").update(source, "utf8").digest("hex");
const AsyncFunction = Object.getPrototypeOf(async function () {}).constructor as new (source: string) => () => Promise<unknown>;
export function validateWidgetSource(source: string) {
  if (!sourceInput.safeParse(source).success || Buffer.from(source, "utf8").toString("utf8") !== source)
    throw new HttpError(400, "Invalid source or source exceeds 32,000 characters.");
  try {
    // Compile a Scriptable async function body for syntax only. Never invoke it.
    new AsyncFunction(source);
  } catch {
    throw new HttpError(422, "JavaScript syntax is invalid. No script was executed.");
  }
  return { valid: true, digest: sha256(source), bytes: Buffer.byteLength(source, "utf8") };
}
export async function activeWidgetAdmin(user: string) {
  return !!(await postgresConnection().query(
    'SELECT 1 FROM identity."user" WHERE id=$1 AND role=\'admin\' AND "emailVerified" AND (NOT coalesce(banned,false) OR "banExpires" <= CURRENT_TIMESTAMP)', [user],
  )).rowCount;
}
export async function assertWidgetAdmin(user: string) {
  if (!await activeWidgetAdmin(user)) throw new HttpError(403, "Widget Studio requires an active verified administrator.");
}
const stylesheetMarker = "// @dacho-widget-ui";
export async function widgetStylesheet() {
  const source = await readFile(new URL("../../../templates/widgets/WidgetUI.js", import.meta.url), "utf8");
  return { source, digest: sha256(source), marker: stylesheetMarker };
}
export async function composeWidgetSource(source: string) {
  if (!source.startsWith(stylesheetMarker + "\n") && !source.startsWith(stylesheetMarker + "\r\n")) return source;
  const stylesheet = await widgetStylesheet();
  return stylesheet.source + "\n" + source.slice(source.indexOf("\n") + 1);
}
export async function bundledWidget(widget: WidgetName) {
  const body = isBuiltIn(widget) ? await readFile(new URL("../../../templates/widgets/" + widgetCatalog[widget].file, import.meta.url), "utf8") : starterSource;
  return composeWidgetSource(body);
}
type Channel = { revision: string; draftId: string | null; developmentId: string | null; name: string };
type Version = { id: string; label: string; digest: string; createdAt: Date };
const fields = 'id,label,digest,created_at AS "createdAt"';
const channelFields = 'revision,draft_id AS "draftId",development_id AS "developmentId",display_name AS name';
async function channel(user: string, widget: WidgetName) {
  return (await postgresConnection().query<Channel>(
    "SELECT "+channelFields+" FROM identity.widget_script_channels WHERE user_id=$1 AND widget=$2",[user,widget],
  )).rows[0] ?? null;
}
async function version(user: string, widget: WidgetName, id: string) {
  const { rows: [result] } = await postgresConnection().query<Version & { source: string }>(
    "SELECT "+fields+",source FROM identity.widget_script_versions WHERE user_id=$1 AND widget=$2 AND id=$3",[user,widget,id],
  );
  if (!result) throw new HttpError(404, "Widget version not found.");
  return result;
}
export async function listWidgetLibrary(user: string) {
  await assertWidgetAdmin(user);
  const { rows } = await postgresConnection().query<Channel & { widget: string }>(
    "SELECT widget,"+channelFields+" FROM identity.widget_script_channels WHERE user_id=$1 ORDER BY display_name,widget", [user],
  );
  return { widgets: [
    ...builtInWidgets.map(widget => {
      const row = rows.find(row => row.widget === widget);
      return { widget, name: widgetCatalog[widget].name, revision: row?.revision ?? null, draftId: row?.draftId ?? null, developmentId: row?.developmentId ?? null, builtIn: true };
    }),
    ...rows.filter(row => !isBuiltIn(row.widget)).map(row => ({ ...row, builtIn: false })),
  ] };
}
export async function createWidget(user: string, input: z.infer<typeof createWidgetInput>) {
  await assertWidgetAdmin(user);
  const result = await postgresConnection().query(
    "INSERT INTO identity.widget_script_channels(user_id,widget,display_name) VALUES($1,$2,$3) ON CONFLICT DO NOTHING",
    [user,input.widget,input.name],
  );
  if (!result.rowCount) throw new HttpError(409,"Widget ID already exists.");
  return studioState(user,input.widget);
}
export async function studioState(user: string, widget: WidgetName) {
  await assertWidgetAdmin(user);
  const state = await channel(user,widget);
  if (!state && !isBuiltIn(widget)) throw new HttpError(404,"Widget not found.");
  const { rows: history } = await postgresConnection().query<Version>(
    "SELECT "+fields+" FROM identity.widget_script_versions WHERE user_id=$1 AND widget=$2 ORDER BY created_at DESC,id DESC LIMIT 50",[user,widget],
  );
  const bundled = await bundledWidget(widget);
  const draft = state?.draftId ? await version(user,widget,state.draftId) : null;
  return { widget, name: isBuiltIn(widget) ? widgetCatalog[widget].name : state!.name, builtIn: isBuiltIn(widget), revision: state?.revision ?? null, draft, developmentId: state?.developmentId ?? null, history, bundled, stableDigest: isBuiltIn(widget) ? sha256(bundled) : null };
}
export async function studioVersion(user: string, widget: WidgetName, id: string) {
  await assertWidgetAdmin(user);
  return version(user,widget,id);
}
async function lockChannel(user: string, widget: WidgetName, expected: string | null) {
  // Advisory transaction lock serializes even the first draft. No user row lock upgrade.
  const db = postgresConnection();
  await db.query("SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))", ["widget-studio:"+user,widget]);
  await assertWidgetAdmin(user);
  const prior = await channel(user,widget);
  if (!prior && !isBuiltIn(widget)) throw new HttpError(404,"Widget not found.");
  if ((prior?.revision ?? null) !== expected) throw new HttpError(409, "Widget changed. Reload the current revision.");
  if (!prior) await db.query("INSERT INTO identity.widget_script_channels(user_id,widget,display_name) VALUES ($1,$2,$3)",[user,widget,isBuiltIn(widget) ? widgetCatalog[widget].name : widget]);
}
export async function saveWidgetDraft(user: string, input: z.infer<typeof draftInput>) {
  const source = await composeWidgetSource(input.source);
  const validation = validateWidgetSource(source);
  return inTransaction(postgresPool(), async db => {
    await lockChannel(user,input.widget,input.expectedRevision);
    const { rows: [draft] } = await db.query<Version>(
      "INSERT INTO identity.widget_script_versions(user_id,widget,source,digest,label) VALUES($1,$2,$3,$4,$5) RETURNING "+fields,
      [user,input.widget,source,validation.digest,input.label],
    );
    const { rows: [state] } = await db.query<Channel>(
      "UPDATE identity.widget_script_channels SET draft_id=$3,revision=gen_random_uuid() WHERE user_id=$1 AND widget=$2 RETURNING "+channelFields,[user,input.widget,draft.id],
    );
    return { ...state, draft };
  });
}
export async function publishWidgetDevelopment(user: string, input: z.infer<typeof publishInput>) {
  return inTransaction(postgresPool(), async db => {
    await lockChannel(user,input.widget,input.expectedRevision);
    if (input.versionId) {
      const selected = await version(user,input.widget,input.versionId);
      validateWidgetSource(selected.source);
    }
    const { rows: [state] } = await db.query<Channel>(
      "UPDATE identity.widget_script_channels SET development_id=$3,revision=gen_random_uuid() WHERE user_id=$1 AND widget=$2 RETURNING "+channelFields,[user,input.widget,input.versionId],
    );
    return state;
  });
}
export async function developmentScript(user: string, widget: WidgetName) {
  await assertWidgetAdmin(user);
  const state = await channel(user,widget);
  if (!state?.developmentId) {
    if (!isBuiltIn(widget)) throw new HttpError(404,"No published development version.");
    const source = await bundledWidget(widget);
    return { channel: "development", versionId: null, source, digest: sha256(source) };
  }
  const published = await version(user,widget,state.developmentId);
  return { channel: "development", versionId: published.id, source: published.source, digest: published.digest };
}
