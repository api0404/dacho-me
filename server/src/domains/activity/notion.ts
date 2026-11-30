import { randomUUID } from "node:crypto";
import { HttpError } from "../../shared/errors.js";
import { NotionError, number, plain, text, type Notion, type Page } from "../integrations/notion/client.js";
import { notionFor } from "../integrations/notion/connection.js";
import {
  activityCalendar, calendarDate, defaultActivityZone, instant, mergeActivityDay, readBuckets, shiftDay,
  type ActivityBatch, type BucketValues, type StoredActivityDay,
} from "./model.js";
import {
  activityCheckpoints, activityFields, activitySettings, beginActivityWrite, clearActivityWrite,
  finishActivityDay, pendingActivityWrites, pinActivityZone, reconciliationDelay,
} from "./store.js";

export async function validateActivitySource(notion: Notion, source: string) {
  const schema = await notion.source(source);
  for (const [name, type] of Object.entries(activityFields)) {
    if (schema.properties[name]?.type !== type)
      throw new HttpError(422, "Daily Activity needs the “" + name + "” Notion property (" + type + ").");
  }
}

function requireActivityConnection(user: string) {
  const config = activitySettings(user);
  const notion = notionFor(user);
  if (!notion || !config.source)
    throw new HttpError(409, "Connect your Notion integration and Daily Activity table in Training settings.");
  return { notion, source: config.source, timezone: config.timezone };
}

async function activityRows(notion: Notion, source: string, from: string, to: string) {
  const pages = await notion.query(source, { and: [
    { property: "Date", date: { on_or_after: from } },
    { property: "Date", date: { on_or_before: to } },
  ] });
  const dates = new Map<string, Page>();
  for (const row of pages) {
    const day = row.properties.Date?.date?.start;
    if (!day || !Number.isFinite(calendarDate(day)) || day < from || day > to)
      throw new HttpError(409, "A Daily Activity row needs a date without a time. Check its Date in Notion.");
    if (dates.has(day))
      throw new HttpError(409, "Daily Activity has more than one active row for " + day + ". Resolve the duplicate in Notion before syncing.");
    dates.set(day, row);
  }
  return dates;
}

function parseRow(row: Page | undefined, schedule: Map<string, number>, timezone: string): StoredActivityDay {
  if (!row) return { steps: {}, captures: {} };
  const field = (key: string) => plain(row.properties[key]?.rich_text);
  if (field("Timezone") !== timezone || field("Source") !== "apple_health" || field("Device") !== "iphone")
    throw new HttpError(409, "A Daily Activity row belongs to a different time zone or source. Check the connected table in Notion.");
  const steps = readBuckets(field("Hourly Steps"), schedule);
  const captures = readBuckets(field("Capture Times"), schedule, true);
  const slots = Object.keys(steps);
  if (!slots.length || slots.length !== Object.keys(captures).length || slots.some(slot => captures[slot] === undefined))
    throw new HttpError(409, "A Daily Activity row has mismatched hourly values and capture times. Check the row in Notion.");
  return { steps, captures };
}

const sortedJson = (values: BucketValues) =>
  JSON.stringify(Object.fromEntries(Object.entries(values).sort(([a], [b]) => a.localeCompare(b))));
const sum = (values: BucketValues) => Object.values(values).reduce((total, value) => total + value, 0);

function dayProperties(day: string, timezone: string, record: StoredActivityDay, write: string) {
  const date = (start: string) => ({ date: { start } });
  const rich = (content: string) => ({ rich_text: text(content) });
  return {
    Day: { title: text(day) }, Date: date(day), "Total Steps": number(sum(record.steps)),
    "Hourly Steps": rich(sortedJson(record.steps)), "Capture Times": rich(sortedJson(record.captures)),
    Source: rich("apple_health"), Device: rich("iphone"), Timezone: rich(timezone),
    "Observed Hours": number(Object.keys(record.steps).length),
    "Last Captured At": date(instant(Math.max(...Object.values(record.captures)))),
    "Sync ID": rich(write),
  };
}

const syncId = (row: Page | undefined) => plain(row?.properties["Sync ID"]?.rich_text);

// Called with the account's Activity lock held. Notion is the record of hourly values.
export async function syncActivity(user: string, batch: ActivityBatch, renew: () => void) {
  const { notion, source, timezone } = requireActivityConnection(user);
  if (timezone && timezone !== batch.timezone)
    throw new HttpError(409, "Use the activity time zone " + timezone + " in the Shortcut.");
  const result = { capturedAt: instant(batch.capturedAt), windowStart: instant(batch.windowStart),
    samples: batch.count, changed: 0, closed: 0, unchanged: 0, stale: 0, daysWritten: 0 };
  const days = [...batch.days.keys()].sort();
  if (!days.length) return result;

  renew();
  const dates = await activityRows(notion, source, days[0], days.at(-1)!);
  const pending = new Map(pendingActivityWrites(user, source).map(write => [write.day, write]));
  const { buckets } = activityCalendar(batch.timezone);
  const changes = days.map(day => {
    const row = dates.get(day);
    const write = pending.get(day);
    if (write && syncId(row) !== write.write_id)
      throw new HttpError(503, "A Notion write for " + day + " is awaiting confirmation. Check Activity sync diagnostics and retry.");
    const schedule = buckets(day);
    const before = parseRow(row, schedule, batch.timezone);
    return {
      day, row, confirmed: write?.write_id,
      ...mergeActivityDay(before, activityCheckpoints(user, source, day), batch.days.get(day)!, batch.capturedAt, schedule),
    };
  });
  // Preserve the calendar even if Notion only accepts part of the batch.
  renew();
  pinActivityZone(user, batch.timezone);

  for (const change of changes) {
    renew();
    const { day, row, next, highWater, confirmed, changed, closed, unchanged, stale } = change;
    if (confirmed) clearActivityWrite(user, source, day, confirmed);
    if (changed || closed) {
      const id = randomUUID();
      const properties = dayProperties(day, batch.timezone, next, id);
      // Journal before sending the write so a crash or a lost response cannot trigger a duplicate create.
      beginActivityWrite(user, source, day, id);
      try {
        if (row) await notion.patch(row.id, { properties });
        else await notion.create(source, properties);
      } catch (error) {
        if (error instanceof NotionError && !error.uncertain) clearActivityWrite(user, source, day, id);
        throw error;
      }
      renew();
      finishActivityDay(user, source, day, highWater, id);
      result.daysWritten++;
    } else if (unchanged) {
      // An unchanged value still advances the stale-write watermark without editing Notion.
      finishActivityDay(user, source, day, highWater);
    }
    result.changed += changed;
    result.closed += closed;
    result.unchanged += unchanged;
    result.stale += stale;
  }
  return result;
}

export async function reconcileActivity(user: string, day: string, allowRetry: boolean, renew: () => void) {
  const { notion, source } = requireActivityConnection(user);
  const pending = pendingActivityWrites(user, source).find(write => write.day === day);
  if (!pending) return { state: "clear" };
  renew();
  const rows = await activityRows(notion, source, day, day);
  const row = rows.get(day);
  renew();
  if (syncId(row) === pending.write_id) {
    clearActivityWrite(user, source, day, pending.write_id);
    return { state: "confirmed" };
  }
  if (allowRetry && Date.now() - pending.started_at >= reconciliationDelay) {
    clearActivityWrite(user, source, day, pending.write_id);
    return { state: "retry_allowed" };
  }
  return { state: "pending" };
}

export interface ActivityBucket { start: string; end: string; steps: number | null; complete: boolean }
export interface DailyActivity {
  day: string;
  steps: number;
  capturedAt: string;
  buckets: ActivityBucket[];
}

// Shared by tracker analytics. Callers supply the authenticated account and date range.
export async function readActivityDays(user: string, from: string, to: string): Promise<DailyActivity[]> {
  if (!Number.isFinite(calendarDate(from)) || !Number.isFinite(calendarDate(to)) || from > to)
    throw new HttpError(400, "Choose a valid Activity date range.");
  const { notion, source, timezone } = requireActivityConnection(user);
  const zone = timezone ?? defaultActivityZone;
  const { buckets } = activityCalendar(zone);
  const rows = await activityRows(notion, source, from, to);
  return [...rows].sort(([a], [b]) => a.localeCompare(b)).map(([day, row]) => {
    const schedule = buckets(day);
    const record = parseRow(row, schedule, zone);
    return {
      day, steps: sum(record.steps), capturedAt: instant(Math.max(...Object.values(record.captures))),
      buckets: [...schedule].map(([start, end]) => ({
        start, end: instant(end), steps: record.steps[start] ?? null, complete: record.captures[start] >= end,
      })),
    };
  });
}

export async function activityHistory(user: string, length: number, now = Date.now()) {
  const settings = activitySettings(user);
  const timezone = settings.timezone ?? defaultActivityZone;
  const connected = !!notionFor(user);
  const to = activityCalendar(timezone).dayAt(now);
  const from = shiftDay(to, 1 - length);
  return { ...settings, connected, timezone, from, to,
    days: connected && settings.source ? await readActivityDays(user, from, to) : [] };
}
