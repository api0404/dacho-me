import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { z } from "zod";
import type { Scope } from "../integrations/oauth.js";
import { defaultWidget, defaults } from "./defaults.js";
import {
  configurationSchema,
  emptyConfiguration,
  validateBindings,
  executeBindings,
  type WidgetConfiguration,
} from "./bindings.js";
import { HttpError } from "../../shared/errors.js";
import {
  inTransaction,
  postgresConnection,
  postgresPool,
} from "../../shared/postgres.js";

export const widgetName = z
  .string()
  .max(64)
  .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/);
export const createWidgetInput = z.strictObject({
  widget: widgetName.refine(
    (id) => !defaultWidget(id),
    "Choose a non-reserved widget ID.",
  ),
  name: z.string().trim().min(1).max(80),
});
export type WidgetName = z.infer<typeof widgetName>;
export const sourceInput = z.string().min(1).max(32000);
export const revisionInput = z.uuid().nullable();
export const draftInput = z.strictObject({
  widget: widgetName,
  source: z
    .string()
    .min(1)
    .max(16000)
    .refine((source) => source.startsWith("// @dacho-widget-ui\n")),
  label: z.string().trim().min(1).max(120),
  expectedRevision: revisionInput,
});
export const configureInput = z.strictObject({
  widget: widgetName,
  name: z.string().trim().min(1).max(80),
  configuration: configurationSchema,
  expectedRevision: revisionInput,
  confirm: z.literal(true),
});
export const deleteInput = z.strictObject({
  widget: widgetName,
  expectedRevision: revisionInput,
  confirm: z.literal(true),
});
export const stylesheetInput = z.strictObject({
  source: z.string().min(1).max(16000).nullable(),
  expectedRevision: revisionInput,
  confirm: z.literal(true),
});
export const publishInput = z.strictObject({
  widget: widgetName,
  versionId: z.uuid().nullable(),
  expectedRevision: revisionInput,
  confirm: z.literal(true),
});
export const sha256 = (source: string) =>
  createHash("sha256").update(source, "utf8").digest("hex");
const AsyncFunction = Object.getPrototypeOf(async function () {})
  .constructor as new (source: string) => () => Promise<unknown>;
export function validateWidgetSource(source: string) {
  if (
    !sourceInput.safeParse(source).success ||
    Buffer.from(source, "utf8").toString("utf8") !== source
  )
    throw new HttpError(
      400,
      "Invalid source or source exceeds 32,000 characters.",
    );
  try {
    // Compile a Scriptable async function body for syntax only. Never invoke it.
    new AsyncFunction(source);
  } catch {
    throw new HttpError(
      422,
      "JavaScript syntax is invalid. No script was executed.",
    );
  }
  return {
    valid: true,
    digest: sha256(source),
    bytes: Buffer.byteLength(source, "utf8"),
  };
}
export async function activeWidgetAdmin(user: string) {
  return !!(
    await postgresConnection().query(
      'SELECT 1 FROM identity."user" WHERE id=$1 AND role=\'admin\' AND "emailVerified" AND (NOT coalesce(banned,false) OR "banExpires" <= CURRENT_TIMESTAMP)',
      [user],
    )
  ).rowCount;
}
export async function assertWidgetAdmin(user: string) {
  if (!(await activeWidgetAdmin(user)))
    throw new HttpError(
      403,
      "Widget Studio requires an active verified administrator.",
    );
}
const stylesheetMarker = "// @dacho-widget-ui";
type Permit = (scope: Scope) => boolean;
export async function widgetStylesheet(user?: string) {
  const stored = user
    ? (
        await postgresConnection().query<{ source: string; revision: string }>(
          "SELECT source,revision FROM identity.widget_stylesheets WHERE user_id=$1",
          [user],
        )
      ).rows[0]
    : undefined;
  const source =
    stored?.source ??
    (await readFile(
      new URL("../../../templates/widgets/WidgetUI.js", import.meta.url),
      "utf8",
    ));
  return {
    source,
    revision: stored?.revision ?? null,
    digest: sha256(source),
    marker: stylesheetMarker,
  };
}
export async function composeWidgetSource(source: string, user?: string) {
  if (!source.startsWith(stylesheetMarker + "\n")) return source;
  const style = await widgetStylesheet(user);
  return style.source + "\n" + source.slice(source.indexOf("\n") + 1);
}
async function starter(widget: string) {
  const def = defaultWidget(widget);
  return def
    ? readFile(
        new URL("../../../templates/widgets/" + def.file, import.meta.url),
        "utf8",
      )
    : `// @dacho-widget-ui\nawait WidgetUI.run({id:${JSON.stringify(widget)},title:"New widget",route:"/",render(data,family,url){return WidgetUI.state("New widget","Configure your data and layout",url);}});\n`;
}
export async function bundledWidget(widget: WidgetName, user?: string) {
  return composeWidgetSource(await starter(widget), user);
}
type Channel = {
  revision: string;
  draftId: string | null;
  developmentId: string | null;
  name: string;
  configuration: WidgetConfiguration | null;
  deleted: boolean;
};
type Version = {
  id: string;
  label: string;
  digest: string;
  createdAt: Date;
  gateway: boolean;
};
const fields = 'id,label,digest,created_at AS "createdAt",gateway';
const channelFields =
  'revision,draft_id AS "draftId",development_id AS "developmentId",display_name AS name,configuration,deleted';
async function channel(user: string, widget: WidgetName) {
  return (
    (
      await postgresConnection().query<Channel>(
        "SELECT " +
          channelFields +
          " FROM identity.widget_script_channels WHERE user_id=$1 AND widget=$2",
        [user, widget],
      )
    ).rows[0] ?? null
  );
}
export async function widgetDefinition(user: string, widget: string) {
  const row = await channel(user, widget),
    def = defaultWidget(widget);
  if (row?.deleted || (!row && !def))
    throw new HttpError(404, "Widget not found.");
  return {
    widget,
    name: row?.name ?? def?.name ?? widget,
    builtIn: !!def,
    revision: row?.revision ?? null,
    draftId: row?.draftId ?? null,
    developmentId: row?.developmentId ?? null,
    configuration: configurationSchema.parse(
      row?.configuration ?? def?.configuration ?? emptyConfiguration,
    ),
  };
}
async function version(user: string, widget: WidgetName, id: string) {
  const {
    rows: [result],
  } = await postgresConnection().query<Version & { source: string }>(
    "SELECT " +
      fields +
      ",source FROM identity.widget_script_versions WHERE user_id=$1 AND widget=$2 AND id=$3",
    [user, widget, id],
  );
  if (!result) throw new HttpError(404, "Widget version not found.");
  return result;
}
export async function widgetLibrary(user: string) {
  const { rows } = await postgresConnection().query<
    Channel & { widget: string }
  >(
    "SELECT widget," +
      channelFields +
      " FROM identity.widget_script_channels WHERE user_id=$1 ORDER BY display_name,widget",
    [user],
  );
  const ids = [
    ...new Set([...Object.keys(defaults), ...rows.map((r) => r.widget)]),
  ];
  return {
    widgets: ids
      .filter((id) => !rows.find((r) => r.widget === id)?.deleted)
      .map((widget) => {
        const row = rows.find((r) => r.widget === widget),
          def = defaultWidget(widget);
        return {
          widget,
          name: row?.name ?? def?.name ?? widget,
          builtIn: !!def,
          revision: row?.revision ?? null,
          draftId: row?.draftId ?? null,
          developmentId: row?.developmentId ?? null,
          configuration: configurationSchema.parse(
            row?.configuration ?? def?.configuration ?? emptyConfiguration,
          ),
        };
      }),
  };
}
export async function listWidgetLibrary(user: string) {
  await assertWidgetAdmin(user);
  return widgetLibrary(user);
}
export async function createWidget(
  user: string,
  input: z.infer<typeof createWidgetInput>,
) {
  await assertWidgetAdmin(user);
  const result = await postgresConnection().query(
    "INSERT INTO identity.widget_script_channels(user_id,widget,display_name,configuration) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING",
    [user, input.widget, input.name, JSON.stringify(emptyConfiguration)],
  );
  if (!result.rowCount) throw new HttpError(409, "Widget ID already exists.");
  return studioState(user, input.widget);
}
export async function studioState(user: string, widget: WidgetName) {
  await assertWidgetAdmin(user);
  const def = await widgetDefinition(user, widget);
  // Always include the current draft and published version, even if they predate the recent history window.
  const { rows: history } = await postgresConnection().query<Version>(
    "SELECT " +
      fields +
      " FROM identity.widget_script_versions WHERE user_id=$1 AND widget=$2 AND (id IN ($3::uuid,$4::uuid) OR id IN (SELECT id FROM identity.widget_script_versions WHERE user_id=$1 AND widget=$2 ORDER BY created_at DESC,id DESC LIMIT 50)) ORDER BY created_at DESC,id DESC",
    [user, widget, def.draftId, def.developmentId],
  );
  const bundled = await starter(widget);
  const draft = def.draftId ? await version(user, widget, def.draftId) : null;
  return {
    ...def,
    draft,
    history,
    bundled,
    stableDigest: def.builtIn
      ? sha256(await composeWidgetSource(bundled, user))
      : null,
  };
}
export async function studioVersion(
  user: string,
  widget: WidgetName,
  id: string,
) {
  await assertWidgetAdmin(user);
  await widgetDefinition(user, widget);
  return version(user, widget, id);
}
async function lockChannel(
  user: string,
  widget: WidgetName,
  expected: string | null,
) {
  const db = postgresConnection();
  await db.query("SELECT pg_advisory_xact_lock(hashtext($1),hashtext($2))", [
    "widget-studio:" + user,
    widget,
  ]);
  await assertWidgetAdmin(user);
  const def = await widgetDefinition(user, widget);
  if (def.revision !== expected)
    throw new HttpError(409, "Widget changed. Reload the current revision.");
  if (!def.revision)
    await db.query(
      "INSERT INTO identity.widget_script_channels(user_id,widget,display_name,configuration) VALUES($1,$2,$3,$4)",
      [user, widget, def.name, JSON.stringify(def.configuration)],
    );
  return def;
}
export async function configureWidget(
  user: string,
  input: z.infer<typeof configureInput>,
  permission?: Permit,
) {
  await assertWidgetAdmin(user);
  await validateBindings(user, input.configuration.bindings, permission);
  return inTransaction(postgresPool(), async (db) => {
    await lockChannel(user, input.widget, input.expectedRevision);
    await db.query(
      "UPDATE identity.widget_script_channels SET display_name=$3,configuration=$4,revision=gen_random_uuid() WHERE user_id=$1 AND widget=$2",
      [user, input.widget, input.name, JSON.stringify(input.configuration)],
    );
    return widgetDefinition(user, input.widget);
  });
}
export async function testWidgetBindings(
  user: string,
  configuration: WidgetConfiguration,
  permission?: Permit,
) {
  await assertWidgetAdmin(user);
  return {
    data: await executeBindings(user, configuration.bindings, permission),
    refreshMinutes: configuration.refreshMinutes,
  };
}
export async function deleteWidget(
  user: string,
  input: z.infer<typeof deleteInput>,
) {
  return inTransaction(postgresPool(), async (db) => {
    await lockChannel(user, input.widget, input.expectedRevision);
    await db.query(
      "UPDATE identity.widget_script_channels SET deleted=true,draft_id=NULL,development_id=NULL,revision=gen_random_uuid() WHERE user_id=$1 AND widget=$2",
      [user, input.widget],
    );
    await db.query(
      "UPDATE identity.widget_tokens SET revoked_at=coalesce(revoked_at,now()) WHERE user_id=$1 AND widget=$2",
      [user, input.widget],
    );
    await db.query(
      "DELETE FROM identity.widget_device_grants WHERE widget=$2 AND device_id IN (SELECT id FROM identity.widget_devices WHERE user_id=$1)",
      [user, input.widget],
    );
    return { widget: input.widget, deleted: true };
  });
}
export async function updateWidgetStylesheet(
  user: string,
  input: z.infer<typeof stylesheetInput>,
) {
  await assertWidgetAdmin(user);
  if (input.source !== null) validateWidgetSource(input.source);
  return inTransaction(postgresPool(), async (db) => {
    await db.query("SELECT pg_advisory_xact_lock(hashtext($1))", [
      "widget-stylesheet:" + user,
    ]);
    const current = await widgetStylesheet(user);
    if (current.revision !== input.expectedRevision)
      throw new HttpError(409, "Stylesheet changed. Reload.");
    if (input.source === null)
      await db.query(
        "DELETE FROM identity.widget_stylesheets WHERE user_id=$1",
        [user],
      );
    else
      await db.query(
        "INSERT INTO identity.widget_stylesheets(user_id,source) VALUES($1,$2) ON CONFLICT(user_id) DO UPDATE SET source=excluded.source,revision=gen_random_uuid()",
        [user, input.source],
      );
    return widgetStylesheet(user);
  });
}
export async function saveWidgetDraft(
  user: string,
  input: z.infer<typeof draftInput>,
) {
  const validation = validateWidgetSource(
    await composeWidgetSource(input.source, user),
  );
  return inTransaction(postgresPool(), async (db) => {
    await lockChannel(user, input.widget, input.expectedRevision);
    const {
      rows: [draft],
    } = await db.query<Version>(
      "INSERT INTO identity.widget_script_versions(user_id,widget,source,digest,label) VALUES($1,$2,$3,$4,$5) RETURNING " +
        fields,
      [user, input.widget, input.source, sha256(input.source), input.label],
    );
    const {
      rows: [state],
    } = await db.query<Channel>(
      "UPDATE identity.widget_script_channels SET draft_id=$3,revision=gen_random_uuid() WHERE user_id=$1 AND widget=$2 RETURNING " +
        channelFields,
      [user, input.widget, draft.id],
    );
    return { ...state, draft, compiledDigest: validation.digest };
  });
}
export async function publishWidgetDevelopment(
  user: string,
  input: z.infer<typeof publishInput>,
) {
  return inTransaction(postgresPool(), async (db) => {
    await lockChannel(user, input.widget, input.expectedRevision);
    if (input.versionId) {
      const selected = await version(user, input.widget, input.versionId);
      if (!selected.gateway)
        throw new HttpError(
          409,
          "Archived script predates the data gateway; save a new shared-style draft.",
        );
      validateWidgetSource(await composeWidgetSource(selected.source, user));
    }
    const {
      rows: [state],
    } = await db.query<Channel>(
      "UPDATE identity.widget_script_channels SET development_id=$3,revision=gen_random_uuid() WHERE user_id=$1 AND widget=$2 RETURNING " +
        channelFields,
      [user, input.widget, input.versionId],
    );
    return state;
  });
}
export async function developmentScript(user: string, widget: WidgetName) {
  await assertWidgetAdmin(user);
  const def = await widgetDefinition(user, widget);
  if (!def.developmentId && !def.builtIn)
    throw new HttpError(404, "No published development version.");
  const body = def.developmentId
    ? (await version(user, widget, def.developmentId)).source
    : await starter(widget);
  const source = await composeWidgetSource(body, user);
  validateWidgetSource(source);
  return {
    channel: "development",
    versionId: def.developmentId,
    source,
    digest: sha256(source),
  };
}
