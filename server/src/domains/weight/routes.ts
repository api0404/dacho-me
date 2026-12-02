import { createHash } from "node:crypto";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { requireAnyModule } from "../identity/authorization.js";
import { HttpError } from "../../shared/errors.js";
import { amount, createOnce, dayOf, object, scopedPage, serialize, today, validDay } from "../nutrition/data.js";
import { number, select, text, uuid, type Page } from "../integrations/notion/client.js";
import { notionFor } from "../integrations/notion/connection.js";
import { registerBodyRoutes } from "./body.js";
import { marker, saveSource, saveTarget, settingsFor, validateSource } from "./settings.js";

const viennaClock = new Intl.DateTimeFormat("sv-SE", {
  timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit",
  hour: "2-digit", minute: "2-digit", hourCycle: "h23",
});
const localMinute = (date: Date) => viennaClock.format(date).replace(" ", "T");

export function dateValue(day: string, time: unknown): string {
  if (time == null || time === "") return day;
  if (typeof time !== "string" || !/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(time))
    throw new HttpError(400, "Enter a time in hours and minutes.");
  const requested = day + "T" + time;
  const utc = Date.parse(requested + ":00Z");
  // Sample both sides of a potential offset change and round-trip through Vienna.
  const offsets = new Set([-24, 0, 24].map(hours => {
    const sample = new Date(utc + hours * 3_600_000);
    return Date.parse(localMinute(sample) + ":00Z") - sample.getTime();
  }));
  const candidates = [...offsets].map(offset => new Date(utc - offset))
    .filter(date => localMinute(date) === requested);
  if (candidates.length !== 1)
    throw new HttpError(422, "That time is missing or repeated in Vienna because of the clock change. Choose another time or leave it blank.");
  return candidates[0].toISOString();
}

export function measurement(page: Page) {
  const stamp = page.properties.Datum?.date?.start;
  const kg = page.properties["Gewicht (kg)"]?.number;
  const day = dayOf(stamp);
  if (!stamp || !day || typeof kg !== "number" || !Number.isFinite(kg) || kg <= 0) return null;
  return {
    id: page.id, day, kg, stamp, recordedAt: page.created_time, time: stamp.length > 10 ? localMinute(new Date(stamp)).slice(11) : "",
    source: page.properties.Quelle?.select?.name ?? "",
    revision: createHash("sha256").update(JSON.stringify([page.last_edited_time, stamp, kg])).digest("base64url"),
  };
}

function recordedDay(value: unknown) {
  const day = validDay(value);
  if (day > today()) throw new HttpError(400, "Choose today or a past date for the measurement.");
  return day;
}

export async function registerWeightRoutes(app: FastifyInstance) {
  const requireWeight = requireAnyModule("weight");
  app.addHook("onRequest", async (request, reply) => {
    reply.header("X-Robots-Tag", "noindex, nofollow");
    await requireWeight(request);
  });
  await registerBodyRoutes(app);
  const user = (request: FastifyRequest) => request.principal!.id;
  const connection = (request: FastifyRequest) => {
    const notion = notionFor(user(request));
    if (!notion) throw new HttpError(409, "Connect your Notion integration in Account settings.");
    return notion;
  };
  const configured = (request: FastifyRequest) => {
    const { source } = settingsFor(user(request));
    if (!source) throw new HttpError(409, "Set your weight data source in Account settings.");
    return { source, notion: connection(request) };
  };
  const write = <T>(request: FastifyRequest, action: () => Promise<T>) =>
    serialize("weight-user:" + user(request), action);

  app.get("/weight/settings", async request => ({
    ...settingsFor(user(request)), connected: !!notionFor(user(request)),
  }));
  app.put("/weight/settings", async request => write(request, async () => {
    const source = uuid(object(request.body).source);
    await validateSource(connection(request), source);
    saveSource(user(request), source);
    return { ...settingsFor(user(request)), connected: true };
  }));
  app.put("/weight/target", async request => write(request, async () => {
    if(settingsFor(user(request)).goalsManaged)throw new HttpError(409,"Edit your body weight target in Goals.");
    saveTarget(user(request), amount(object(request.body).target, 1000, 1));
    return { target: settingsFor(user(request)).target };
  }));
  app.get("/weight/measurements", async request => {
    const { source, notion } = configured(request);
    const pages = await notion.query(source, undefined, [{ property: "Datum", direction: "ascending" }]);
    const measurements = pages.map(measurement).filter(entry => entry !== null);
    return { measurements, omitted: pages.length - measurements.length };
  });
  app.post("/weight/measurements", async request => write(request, async () => {
    const { source, notion } = configured(request);
    const input = object(request.body);
    const kg = amount(input.kg, 1000, 1), day = recordedDay(input.day), stamp = dateValue(day, input.time);
    const booking = uuid(input.booking);
    const schema = await validateSource(notion, source);
    if (!schema.properties[marker])
      await notion.request("/data_sources/" + source, "PATCH", { properties: { [marker]: { rich_text: {} } } });
    const page = await createOnce("weight:" + source + ":" + booking,
      async () => (await notion.query(source, { property: marker, rich_text: { equals: booking } }))[0],
      () => notion.create(source, {
        Messung: { title: text("Messung") }, Datum: { date: { start: stamp } },
        "Gewicht (kg)": number(kg), Quelle: select("Manuell"), [marker]: { rich_text: text(booking) },
      }),
    );
    const result = measurement(page);
    if (!result || result.kg !== kg || result.day !== day ||
        (stamp.length > 10 ? Date.parse(result.stamp) !== Date.parse(stamp) : result.stamp !== stamp))
      throw new HttpError(409, "This measurement was already saved with different details. Refresh the history.");
    return result;
  }));
  app.patch<{ Params: { id: string } }>("/weight/measurements/:id", async request => write(request, async () => {
    const { source, notion } = configured(request);
    const id = uuid(request.params.id);
    const input = object(request.body);
    const entry = measurement(await scopedPage(notion, source, id));
    if (!entry || entry.revision !== input.revision)
      throw new HttpError(409, "This measurement changed in Notion. Refresh before editing.");
    const kg = amount(input.kg, 1000, 1), day = recordedDay(input.day);
    const unchangedDate = day === entry.day && (input.time ?? "") === entry.time;
    const date = unchangedDate ? {} : { Datum: { date: { start: dateValue(day, input.time) } } };
    return measurement(await notion.patch(id, { properties: { "Gewicht (kg)": number(kg), ...date } }));
  }));
  app.delete<{ Params: { id: string }; Querystring: { revision?: string } }>(
    "/weight/measurements/:id", async (request, reply) => write(request, async () => {
      const { source, notion } = configured(request);
      const id = uuid(request.params.id);
      const entry = measurement(await scopedPage(notion, source, id));
      if (!entry || entry.revision !== request.query.revision)
        throw new HttpError(409, "This measurement changed in Notion. Refresh before removing it.");
      await notion.patch(id, { in_trash: true });
      return reply.code(204).send();
    }),
  );
}
