import { computed, ref, type Ref } from "vue";
import { displayDay } from "./report-format";

type Period = "day" | "week" | "month" | "custom";
const isoDay = (time: number) => new Date(time).toISOString().slice(0, 10);
export const shift = (day: string, days: number) =>
  isoDay(Date.parse(day + "T00:00:00Z") + days * 86400000);
export const isPastDay = (day: string | null, today: string): day is string =>
  !!day &&
  /^\d{4}-\d{2}-\d{2}$/.test(day) &&
  Number.isFinite(Date.parse(day)) &&
  day <= today;

/** The first and last calendar day of a period, not limited to today. */
export function periodDays(period: Exclude<Period, "custom">, day: string) {
  const month = (offset: number, date: number) =>
    isoDay(Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1 + offset, date));
  if (period === "month") return { from: month(0, 1), to: month(1, 0) };
  if (period === "day") return { from: day, to: day };
  const weekday = (new Date(day + "T00:00:00Z").getUTCDay() + 6) % 7;
  return { from: shift(day, -weekday), to: shift(day, 6 - weekday) };
}

export function useHistoryRange(zone: Ref<string>, linkedDay: string | null) {
  const localToday = () =>
    new Intl.DateTimeFormat("sv-SE", {
      timeZone: zone.value,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
    }).format(new Date());
  const today = ref(localToday());
  const period = ref<Period>("day");
  const selectedDay = ref(
    isPastDay(linkedDay, today.value) ? linkedDay : today.value,
  );
  const custom = ref({ from: today.value, to: today.value });
  const from = computed(() =>
    period.value === "custom"
      ? custom.value.from
      : periodDays(period.value, selectedDay.value).from,
  );
  const to = computed(() => {
    if (period.value === "custom") return custom.value.to;
    const end = periodDays(period.value, selectedDay.value).to;
    return end > today.value ? today.value : end;
  });
  const canAdvance = computed(() => to.value < today.value);
  const label = computed(() =>
    period.value === "month"
      ? displayDay(from.value, { month: "long", year: "numeric" })
      : from.value === to.value
        ? displayDay(from.value, {
            weekday: "long",
            day: "numeric",
            month: "short",
          })
        : displayDay(from.value) + " – " + displayDay(to.value),
  );
  return {
    today,
    period,
    selectedDay,
    from,
    to,
    label,
    canAdvance,
    localToday,
    choose(mode: Exclude<Period, "custom">) {
      if (period.value === "custom") selectedDay.value = custom.value.to;
      period.value = mode;
    },
    move(direction: 1 | -1) {
      if (period.value === "custom" || (direction > 0 && !canAdvance.value))
        return;
      const { from: first, to: last } = periodDays(
        period.value,
        selectedDay.value,
      );
      // The day before or after the period lies in the neighboring period.
      const next = periodDays(
        period.value,
        direction > 0 ? shift(last, 1) : shift(first, -1),
      ).from;
      selectedDay.value = next > today.value ? today.value : next;
    },
    /** Selects up to 31 days. Returns false if the range is not valid. */
    select(first: string, last: string) {
      if (
        !first ||
        !last ||
        first > last ||
        last > today.value ||
        last > shift(first, 30)
      )
        return false;
      if (first !== from.value || last !== to.value) {
        custom.value = { from: first, to: last };
        period.value = "custom";
      }
      return true;
    },
  };
}
export type HistoryRange = ReturnType<typeof useHistoryRange>;
