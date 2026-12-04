import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { db } from "../../shared/database.js";
import { HttpError } from "../../shared/errors.js";
import { dateValue } from "./measurement.js";
import { amount, dayOf, object, scopedPage, serialize, today, validDay } from "../nutrition/data.js";
import { NotionError, number, plain, text, uuid, type Notion, type Page } from "../integrations/notion/client.js";
import { notionFor } from "../integrations/notion/connection.js";
import { bodySourceFor, saveBodySource } from "./settings.js";


db.exec(`CREATE TABLE IF NOT EXISTS body_measurement_bookings (
  user_id TEXT NOT NULL REFERENCES user(id) ON DELETE CASCADE,
  source TEXT NOT NULL,
  booking TEXT NOT NULL,
  fingerprint TEXT NOT NULL,
  page_id TEXT,
  PRIMARY KEY (user_id, source, booking)
)`);

type Schema = { title: string; fields: string[]; notes: boolean };

export async function readBodySchema(notion: Notion, source: string): Promise<Schema> {
  const { properties } = await notion.source(source);
  const title = Object.keys(properties).find(name => properties[name].type === "title");
  const fields = Object.keys(properties).filter(name => properties[name].type === "number");
  if (!title || properties.Date?.type !== "date" || !fields.length)
    throw new HttpError(422, "Add a Date property and at least one Number property to the body measurements table.");
  if (properties.Notes && properties.Notes.type !== "rich_text")
    throw new HttpError(422, "The Notes property in Notion must use the Text type.");
  return { title, fields, notes: properties.Notes?.type === "rich_text" };
}

function rowFrom(page: Page, fields: string[]) {
  const day = dayOf(page.properties.Date?.date?.start);
  const values = fields.flatMap(field => {
    const value = page.properties[field]?.number;
    return typeof value === "number" && Number.isFinite(value) ? [{ field, value }] : [];
  });
  if (!day) return null;
  const notes = plain(page.properties.Notes?.rich_text);
  const revision = createHash("sha256").update(JSON.stringify([page.last_edited_time, page.properties.Date?.date?.start, values, notes]))
    .digest("base64url");
  return { id: page.id, day, measuredAt: page.properties.Date?.date?.start ?? day, recordedAt: page.created_time, values, notes, revision };
}

function connection(id: string) {
  const notion = notionFor(id);
  if (!notion) throw new HttpError(409, "Connect Notion in Account settings first.");
  return notion;
}
async function configured(id: string) {
  const source = bodySourceFor(id);
  if (!source) throw new HttpError(409, "Connect a body measurements table first.");
  const notion = connection(id);
  return { source, notion, schema: await readBodySchema(notion, source) };
}
function inputFor(body: unknown, schema: Schema) {
  const input = object(body);
  const day = validDay(input.day);
  if (day > today()) throw new HttpError(400, "Choose today or a past date.");
  const stamp = dateValue(day, input.time);
  const submitted = input.values === undefined && typeof input.field === "string"
    ? { [input.field]: input.value } : object(input.values);
  const values = Object.entries(submitted).sort(([a], [b]) => a.localeCompare(b)).map(([field, value]) => {
    if (!schema.fields.includes(field)) throw new HttpError(422, "Choose a Number property from your Notion table.");
    return [field, value === null ? null : amount(value, 1_000_000, 0)] as const;
  });
  const notes = input.notes;
  if (notes !== undefined && (typeof notes !== "string" || notes.length > 1800))
    throw new HttpError(400, "Notes can contain up to 1,800 characters.");
  if (notes && !schema.notes) throw new HttpError(422, "Add a Text property named Notes to the Notion table.");
  return { input, day, stamp, values, notes };
}
function propertiesFor(schema: Schema, values: ReadonlyArray<readonly [string, number | null]>, notes?: string) {
  return {
    ...Object.fromEntries(values.map(([field, value]) => [field, value === null ? { number: null } : number(value)])),
    ...(schema.notes && notes !== undefined ? { Notes: { rich_text: notes ? text(notes) : [] } } : {}),
  };
}

export async function readBodyRows(id: string) {
  const { notion, source, schema } = await configured(id);
  const pages = await notion.query(source, undefined, [{ property: "Date", direction: "descending" }]);
  return { fields: schema.fields, notes: schema.notes, rows: pages.map(page => rowFrom(page, schema.fields)).filter(row => row !== null) };
}

export async function createBodyRow(id: string, body: unknown) {
  const { notion, source, schema } = await configured(id);
  const { input, day, stamp, values, notes } = inputFor(body, schema);
  const booking = uuid(input.booking);
  const fingerprint = JSON.stringify([stamp, values, notes ?? ""]);
  const key = [id, source, booking];
  const previous = db.prepare("SELECT fingerprint,page_id FROM body_measurement_bookings WHERE user_id=? AND source=? AND booking=?")
    .get(...key) as { fingerprint: string; page_id: string | null } | undefined;
  if (previous) {
    if (previous.fingerprint !== fingerprint) throw new HttpError(409, "This submission was already used for another measurement.");
    if (!previous.page_id) throw new HttpError(503, "Notion did not confirm this save. Refresh and check the history before submitting again.");
    return rowFrom(await scopedPage(notion, source, previous.page_id), schema.fields);
  }
  db.prepare("INSERT INTO body_measurement_bookings (user_id,source,booking,fingerprint) VALUES (?,?,?,?)").run(...key, fingerprint);
  let page: Page;
  try {
    page = await notion.create(source, {
      [schema.title]: { title: text(day) }, Date: { date: { start: stamp } },
      ...propertiesFor(schema, values, notes),
    });
  } catch (error) {
    if (error instanceof NotionError && !error.uncertain)
      db.prepare("DELETE FROM body_measurement_bookings WHERE user_id=? AND source=? AND booking=?").run(...key);
    throw error;
  }
  db.prepare("UPDATE body_measurement_bookings SET page_id=? WHERE user_id=? AND source=? AND booking=?").run(page.id, ...key);
  return rowFrom(page, schema.fields);
}

export async function updateBodyRow(id: string, rawId: string, body: unknown) {
  const { notion, source, schema } = await configured(id);
  const { input, day, stamp, values, notes } = inputFor(body, schema);
  const page = await scopedPage(notion, source, uuid(rawId));
  const row = rowFrom(page, schema.fields);
  if (!row || row.revision !== input.revision)
    throw new HttpError(409, "This measurement changed in Notion. Refresh before editing.");
  if (input.values === undefined && row.values.length > 1 && day !== row.day)
    throw new HttpError(422, "Edit the full session to change its date.");
  const date = day === row.day && input.time === undefined ? {} : { Date: { date: { start: stamp } } };
  return rowFrom(await notion.patch(page.id, { properties: {
    ...date, [schema.title]: { title: text(day) }, ...propertiesFor(schema, values, notes),
  } }), schema.fields);
}

export async function deleteBodyRow(id: string, rawId: string, revision: unknown) {
  const { notion, source, schema } = await configured(id);
  const page = await scopedPage(notion, source, uuid(rawId));
  const row = rowFrom(page, schema.fields);
  if (!row || row.revision !== revision)
    throw new HttpError(409, "This measurement changed in Notion. Refresh before removing it.");
  await notion.patch(page.id, { in_trash: true });
  return { id: page.id, deleted: true };
}

export async function registerBodyRoutes(app: FastifyInstance) {
  const user = (request: FastifyRequest) => request.principal!.id;
  const write = <T>(request: FastifyRequest, action: () => Promise<T>) => serialize("weight-user:" + user(request), action);
  app.get("/weight/body/settings", async request => ({
    source: bodySourceFor(user(request)), connected: !!notionFor(user(request)),
  }));
  app.put("/weight/body/settings", async request => write(request, async () => {
    const id = user(request);
    const input = object(request.body);
    if (input.source === null) {
      db.prepare("DELETE FROM body_measurement_sources WHERE user_id=?").run(id);
      return { source: null, connected: !!notionFor(id) };
    }
    const source = uuid(input.source);
    await readBodySchema(connection(id), source);
    saveBodySource(id, source);
    return { source, connected: true };
  }));
  app.get("/weight/body/readings", request => readBodyRows(user(request)));
  app.post("/weight/body/readings", request => write(request, () => createBodyRow(user(request), request.body)));
  app.patch<{ Params: { id: string } }>("/weight/body/readings/:id", request =>
    write(request, () => updateBodyRow(user(request), request.params.id, request.body)));
  app.delete<{ Params: { id: string }; Querystring: { revision?: string } }>(
    "/weight/body/readings/:id", async (request, reply) => write(request, async () => {
      await deleteBodyRow(user(request), request.params.id, request.query.revision);
      return reply.code(204).send();
    }),
  );
}
