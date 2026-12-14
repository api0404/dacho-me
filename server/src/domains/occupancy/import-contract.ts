export interface StudioIdentity {
  tenant: string;
  external_id: string;
  time_zone: string;
}
export type Hour = {
  start: number;
  end: number;
  percentage: number;
  current: boolean;
};
export type Forecast = { start: number; percentage: number };

const formats = new Map<string, Intl.DateTimeFormat>();
export function localHour(timestamp: number, zone: string) {
  let format = formats.get(zone);
  if (!format) {
    format = new Intl.DateTimeFormat("en-CA", {
      timeZone: zone,
      weekday: "long",
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      hourCycle: "h23",
    });
    formats.set(zone, format);
  }
  const parts = Object.fromEntries(
    format.formatToParts(timestamp).map((item) => [item.type, item.value]),
  );
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    weekday: parts.weekday.toUpperCase(),
    hour: Number(parts.hour),
    minute: Number(parts.minute),
  };
}

export function nextLocalHour(after: number, zone: string) {
  const minute = 60_000;
  const candidate =
    Math.floor(after / minute) * minute +
    (60 - localHour(after, zone).minute) * minute;
  const offset = localHour(candidate, zone).minute;
  if (!offset) return candidate;
  // A fractional DST shift can move the estimated boundary off the hour.
  const earlier = candidate - offset * minute;
  return earlier > after && localHour(earlier, zone).minute === 0
    ? earlier
    : candidate + (60 - offset) * minute;
}

