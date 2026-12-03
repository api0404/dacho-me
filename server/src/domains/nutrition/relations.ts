import { HttpError } from "../../shared/errors.js";
import { dayOf, scopedPage, shift } from "../../shared/notion-data.js";
import { Notion, NotionError, dateFilter, isActivePage, uuid, type Json, type Page } from "../integrations/notion/client.js";
import type { Sources } from "./settings.js";

async function dailyEntryFields(notion: Notion, sources: Sources) {
  const daily = await notion.source(sources.daily);
  return Object.entries(daily.properties).flatMap(([name, property]) => {
    const link = property.relation;
    return property.type === "relation" && link && !Array.isArray(link) &&
      link.data_source_id && uuid(link.data_source_id) === sources.entries ? [name] : [];
  });
}

async function unlink(notion: Notion, log: Page, fields: string[], removed: ReadonlySet<string>) {
  const properties: Json = {};
  let count = 0;
  for (const field of fields) {
    const ids = await notion.relationIds(log, field);
    const keep = ids.filter(id => !removed.has(id));
    if (keep.length === ids.length) continue;
    if (keep.length > 100) throw new HttpError(422, "Notion cannot update a relation with more than 100 links.");
    properties[field] = { relation: keep.map(id => ({ id })) };
    count += ids.length - keep.length;
  }
  if (count) await notion.patch(log.id, { properties });
  return count;
}

export async function deleteEntry(notion: Notion, sources: Sources, id: string, revision?: string) {
  const options = { includeInactive: true };
  const entry = await scopedPage(notion, sources.entries, id, options);
  const active = isActivePage(entry);
  if (active && entry.last_edited_time !== revision)
    throw new HttpError(409, "This entry changed in Notion. Refresh and try again.");

  const fields = await dailyEntryFields(notion, sources);
  const attached = fields.length && Array.isArray(entry.properties.Tageslog?.relation)
    ? await notion.relationIds(entry, "Tageslog") : [];
  if (active) {
    let trashed: Page;
    try {
      trashed = await notion.patch(id, { in_trash: true });
    } catch (error) {
      if (!(error instanceof NotionError) || !error.uncertain) throw error;
      trashed = await scopedPage(notion, sources.entries, id, options);
      if (isActivePage(trashed)) throw error;
    }
    if (isActivePage(trashed)) throw new HttpError(502, "Notion did not confirm moving this entry to trash.");
  }

  if (!fields.length) return;
  try {
    const day = dayOf(entry.properties.Datum?.date?.start);
    const filters: Json[] = fields.map(property => ({ property, relation: { contains: id } }));
    // A relation filter may omit a trashed target. Also look at logs for the
    // entry date and any logs explicitly linked on the entry.
    if (day) filters.push({ and: [dateFilter("on_or_after", shift(day, -1)), dateFilter("on_or_before", shift(day, 1))] });
    const logs = await notion.query(sources.daily, filters.length === 1 ? filters[0] : { or: filters });
    const visible = new Set(logs.map(log => uuid(log.id)));
    const logIds = new Set([...attached, ...visible]);
    for (const logId of logIds) {
      const log = await scopedPage(notion, sources.daily, logId, options).catch(error => {
        if (!visible.has(logId) && error instanceof HttpError && error.status === 404) return undefined;
        throw error;
      });
      if (log && isActivePage(log)) await unlink(notion, log, fields, new Set([id]));
    }
  } catch (error) {
    if (!(error instanceof HttpError)) throw error;
    throw new HttpError(503, "The entry is in Notion trash, but its daily-log links could not be confirmed. Retry removal or repair the links in Nutrition settings.");
  }
}

export async function repairDailyLinks(notion: Notion, sources: Sources) {
  const fields = await dailyEntryFields(notion, sources);
  if (!fields.length) return { removed: 0, unverified: 0 };
  const [entries, logs] = await Promise.all([notion.query(sources.entries), notion.query(sources.daily)]);
  const active = new Set(entries.map(entry => uuid(entry.id)));
  const inactive = new Set<string>();
  const unverified = new Set<string>();
  let removed = 0;
  for (const log of logs) {
    const stale = new Set<string>();
    for (const field of fields) {
      for (const id of await notion.relationIds(log, field)) {
        if (active.has(id) || unverified.has(id)) continue;
        if (!inactive.has(id)) {
          try {
            const entry = await scopedPage(notion, sources.entries, id, { includeInactive: true });
            if (isActivePage(entry)) { active.add(id); continue; }
            inactive.add(id);
          } catch (error) {
            // A missing result can also be a permissions issue, so retain that link.
            if (!(error instanceof HttpError) || error.status !== 404) throw error;
            unverified.add(id);
            continue;
          }
        }
        stale.add(id);
      }
    }
    if (stale.size) {
      const latest = await scopedPage(notion, sources.daily, log.id);
      removed += await unlink(notion, latest, fields, stale);
    }
  }
  return { removed, unverified: unverified.size };
}

export async function unlinkPreviousDailyLogs(notion: Notion, sources: Sources, id: string, previousDay: string) {
  const entry = await scopedPage(notion, sources.entries, id);
  const retained = new Set(await notion.relationIds(entry, "Tageslog"));
  const fields = await dailyEntryFields(notion, sources);
  if (!fields.length) return;
  const matching = fields.map(property => ({ property, relation: { contains: id } }));
  const filters: Json[] = [...matching, { and: [
    dateFilter("on_or_after", shift(previousDay, -1)), dateFilter("on_or_before", shift(previousDay, 1)),
  ] }];
  const logs = await notion.query(sources.daily, { or: filters });
  for (const log of logs) {
    if (!retained.has(uuid(log.id))) await unlink(notion, await scopedPage(notion, sources.daily, log.id), fields, new Set([id]));
  }
}
