import { createHash } from "node:crypto";
import { HttpError } from "../../shared/errors.js";
import { dayOf } from "../../shared/notion-data.js";
import type { Page } from "../integrations/notion/client.js";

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

