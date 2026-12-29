import { formatDate, formatWeight } from "../../shared/format.ts";
import type { Measurement } from "./model.ts";

/** The newest entry. An entry without a time counts as the start of its day. */
export const latestWeight = (
  measurements: readonly Measurement[],
): Measurement | undefined =>
  measurements.reduce<Measurement | undefined>(
    (latest, entry) => (!latest || entry.stamp > latest.stamp ? entry : latest),
    undefined,
  );

/** "+0.45 kg since 28 Dec 2026", as a second look at what was typed. */
export function weightChange(kg: number, last: Measurement) {
  const change = Math.round((kg - last.kg) * 100) / 100;
  return (
    (change
      ? (change > 0 ? "+" : "−") + formatWeight(Math.abs(change)) + " kg"
      : "No change") +
    " since " +
    formatDate(last.day)
  );
}

/** Why a weight needs a second look, or undefined. A typo is usually far off. */
export function unusualWeight(kg: number, last?: Measurement) {
  if (last)
    return Math.round(Math.abs(kg - last.kg) * 100) > 300
      ? "Your last weight was " + formatWeight(last.kg) + " kg."
      : undefined;
  return kg < 30 || kg > 250 ? "This is an unusual weight." : undefined;
}
