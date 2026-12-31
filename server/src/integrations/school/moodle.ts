import { shiftDay } from "../../shared/calendar.js";
// Reads Moodle's own calendar export link; no API token or password needed.
import type { Http } from "./http.js";
import {
  schoolTime,
  SchoolError,
  type Pulled,
  type SchoolItem,
} from "./model.js";

export function moodleLink(value: string): string {
  let url: URL;
  try {
    url = new URL(value.trim());
  } catch {
    throw new SchoolError("unreadable", "Paste the complete calendar link.");
  }
  if (
    url.protocol !== "https:" ||
    url.username ||
    url.password ||
    !url.pathname.endsWith("/calendar/export_execute.php") ||
    !url.searchParams.get("authtoken")
  )
    throw new SchoolError(
      "unreadable",
      "This is not a Moodle calendar export link.",
    );
  url.hash = "";
  // The widest preset Moodle offers everywhere: 5 days back, 60 ahead. A
  // site's custom range can be wider, so keep that choice.
  if (url.searchParams.get("preset_time") !== "custom")
    url.searchParams.set("preset_time", "recentupcoming");
  if (!url.searchParams.has("preset_what"))
    url.searchParams.set("preset_what", "all");
  return url.href;
}

const unescape = (value: string) =>
  value
    .replace(/\\([nN,;\\])/g, (_match, c: string) =>
      c.toLowerCase() === "n" ? "\n" : c,
    )
    .trim();
function readTime(name: string, value: string): { at: Date; day?: string } {
  const match = /^(\d{4})(\d\d)(\d\d)(?:T(\d\d)(\d\d)\d\d(Z?))?$/.exec(value);
  if (!match)
    throw new SchoolError("unreadable", "Moodle sent an invalid date.");
  const day = match[1] + "-" + match[2] + "-" + match[3];
  if (!match[4] || /VALUE=DATE(?:;|$)/i.test(name))
    return { at: schoolTime(day), day };
  const time = match[4] + ":" + match[5];
  return {
    at: match[6] ? new Date(day + "T" + time + ":00Z") : schoolTime(day, time),
  };
}
export function readMoodleCalendar(source: string): SchoolItem[] {
  const items: SchoolItem[] = [];
  let event: Map<string, { name: string; value: string }> | undefined;
  let nested = 0;
  for (const line of source.replace(/\r?\n[ \t]/g, "").split(/\r?\n/)) {
    if (line === "BEGIN:VEVENT") event = new Map();
    else if (event && line.startsWith("BEGIN:")) nested++;
    else if (event && nested && line.startsWith("END:")) nested--;
    else if (event && line === "END:VEVENT") {
      const get = (key: string) => event!.get(key)?.value ?? "";
      const start = event.get("DTSTART"),
        end = event.get("DTEND");
      if (get("UID") && start) {
        const from = readTime(start.name, start.value);
        const to = end ? readTime(end.name, end.value).at : from.at;
        items.push({
          id: get("UID").slice(0, 300),
          title: "Moodle: " + (unescape(get("SUMMARY")) || "Untitled"),
          startsAt: from.at,
          endsAt: from.day
            ? to > from.at
              ? to
              : schoolTime(shiftDay(from.day, 1))
            : to > from.at
              ? to
              : from.at,
          day: from.day,
          location: unescape(get("LOCATION")),
          detail: [unescape(get("CATEGORIES")), unescape(get("DESCRIPTION"))]
            .filter(Boolean)
            .join("\n"),
        });
      }
      event = undefined;
    } else if (event && !nested) {
      const split = /^([^:"]*(?:"[^"]*"[^:"]*)*):(.*)$/.exec(line);
      if (split)
        event.set(split[1]!.split(";")[0]!.toUpperCase(), {
          name: split[1]!,
          value: split[2]!,
        });
    }
  }
  return items;
}

export async function pullMoodle(link: string, http: Http): Promise<Pulled> {
  const response = await http(new URL(link));
  if (response.status >= 500 || response.status === 429)
    throw new SchoolError("unavailable", "Moodle is unavailable.");
  // Moodle answers an expired link with a short plain-text page.
  if (response.status !== 200 || !/^\s*BEGIN:VCALENDAR/.test(response.body))
    throw new SchoolError(
      "auth",
      "Moodle no longer accepts this calendar link. Create a new one and reconnect.",
    );
  if (!/END:VCALENDAR\s*$/.test(response.body))
    throw new SchoolError("unreadable", "Moodle sent an incomplete calendar.");
  return {
    kinds: { deadline: readMoodleCalendar(response.body) },
    unavailable: [],
  };
}
