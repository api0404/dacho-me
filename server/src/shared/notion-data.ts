import { HttpError } from "./errors.js";
import { Notion, NotionError, isActivePage, uuid, type Json, type Page } from "../domains/integrations/notion/client.js";

const vienna = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna", year: "numeric", month: "2-digit", day: "2-digit" });
export const today = () => vienna.format(new Date());
export function dayOf(value?: string): string {
  if (!value) return "";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  const date = new Date(value);
  return Number.isFinite(date.getTime()) ? vienna.format(date) : "";
}
export function validDay(value: unknown): string {
  if (typeof value !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(value))
    throw new HttpError(400, "Choose a date.");
  const date = new Date(value + "T12:00:00Z");
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== value)
    throw new HttpError(400, "Choose a valid date.");
  return value;
}
export function shift(day: string, delta: number): string {
  const date = new Date(day + "T12:00:00Z");
  date.setUTCDate(date.getUTCDate() + delta);
  return date.toISOString().slice(0, 10);
}


export function object(value: unknown): Json {
  if (!value || typeof value !== "object" || Array.isArray(value)) throw new HttpError(400, "Invalid nutrition request.");
  return value as Json;
}
export function str(value: unknown, maximum: number, required = false) {
  if (typeof value !== "string" || value.trim().length > maximum || (required && !value.trim()))
    throw new HttpError(400, "Check the required fields and text lengths.");
  return value.trim();
}
export function amount(value: unknown, max: number, min = 0) {
  if (typeof value !== "number" || !Number.isFinite(value) || value < min || value > max)
    throw new HttpError(400, "Enter a number between " + min + " and " + max + ".");
  return value;
}

export async function scopedPage(notion: Notion, source: string, id: string, { includeInactive = false } = {}) {
  let page: Page;
  try { page = await notion.page(id); }
  catch (error) {
    if (error instanceof NotionError && error.upstreamStatus === 404) throw new HttpError(404, "This record was not found.");
    throw error;
  }
  if ((!includeInactive && !isActivePage(page)) || page.parent.type !== "data_source_id" ||
      !page.parent.data_source_id || uuid(page.parent.data_source_id) !== source)
    throw new HttpError(404, "This record was not found in the configured data source.");
  return page;
}


const uncertainCreates = new Map<string, number>();
export async function createOnce<T>(key: string, find: () => Promise<T | undefined>, create: () => Promise<T>) {
  const prior = await find();
  if (prior) {
    uncertainCreates.delete(key);
    return prior;
  }
  const cutoff = Date.now() - 24 * 60 * 60_000;
  for (const [id, time] of uncertainCreates) if (time < cutoff) uncertainCreates.delete(id);
  if (uncertainCreates.has(key))
    throw new HttpError(503, "The previous write is still unconfirmed. Check Notion or retry this same action shortly.");
  try { return await create(); }
  catch (error) {
    if (!(error instanceof NotionError) || !error.uncertain) throw error;
    uncertainCreates.set(key, Date.now());
    const written = await find().catch(() => undefined);
    if (written) {
      uncertainCreates.delete(key);
      return written;
    }
    throw new HttpError(503, "Notion did not confirm the write. Retry this same action to check whether it was saved.");
  }
}
