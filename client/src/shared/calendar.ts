import { ref } from "vue";
export const defaultTimezone = "Europe/Vienna";
export const accountTimezone = ref(defaultTimezone);
export function calendarDay(value: Date | number = Date.now()) {
  return new Intl.DateTimeFormat("sv-SE", {
    timeZone: accountTimezone.value,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(value);
}
export function setCalendarTimezone(value?: string) {
  accountTimezone.value = value || defaultTimezone;
}
