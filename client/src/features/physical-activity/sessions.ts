import { formatDuration } from "../../shared/format.ts";

interface SessionSummary {
  sport: string;
  title: string;
  day: string;
  durationSeconds: number | null;
}
export const sessionTitle = (session: { title: string; sport: string }) =>
  session.title || session.sport;

const DAY = 86_400_000;
const mondayOf = (day: string) => {
  const stamp = Date.parse(day + "T12:00:00Z");
  const weekday = (new Date(stamp).getUTCDay() + 6) % 7;
  return new Date(stamp - weekday * DAY).toISOString().slice(0, 10);
};
const range = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  year: "numeric",
  timeZone: "UTC",
});

/**
 * Sessions by calendar week, newest first. With `more` records still to load, the
 * oldest week can be cut short, so it gets no totals.
 */
export function sessionWeeks<T extends SessionSummary>(
  sessions: readonly T[],
  today: string,
  more = false,
) {
  const weeks = new Map<string, T[]>();
  for (const session of sessions) {
    const start = mondayOf(session.day);
    const week = weeks.get(start);
    if (week) week.push(session);
    else weeks.set(start, [session]);
  }
  const current = mondayOf(today);
  const previous = mondayOf(
    new Date(Date.parse(current + "T12:00:00Z") - DAY)
      .toISOString()
      .slice(0, 10),
  );
  return [...weeks].map(([start, items], index) => {
    const from = new Date(start + "T12:00:00Z");
    const known = items.filter((item) => item.durationSeconds !== null);
    const seconds = known.reduce(
      (total, item) => total + (item.durationSeconds ?? 0),
      0,
    );
    const unknown = items.length - known.length;
    return {
      start,
      label:
        start === current
          ? "This week"
          : start === previous
            ? "Last week"
            : range.formatRange(from, new Date(from.getTime() + 6 * DAY)),
      sessions: items,
      summary:
        more && index === weeks.size - 1
          ? ""
          : [
              items.length + (items.length === 1 ? " session" : " sessions"),
              known.length ? formatDuration(seconds) : "",
              unknown && known.length ? unknown + " without duration" : "",
            ]
              .filter(Boolean)
              .join(" · "),
    };
  });
}
