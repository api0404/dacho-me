import { shiftDay } from "../../shared/calendar.js";
import { pearson, spearman, type Pair } from "./statistics.js";

type DatedPair = Pair & { day: string };
export const discoveryPolicy = {
  version: "1",
  maxMetrics: 12,
  maxDays: 90,
  maxDailyPairs: 66,
  maxCurated: 4,
  minPairs: 30,
  minCoverage: 0.6,
  minHalfPairs: 12,
  minEffect: 0.35,
  minHalfEffect: 0.2,
};
const finite = (n: number | null): n is number =>
  n !== null && Number.isFinite(n);

export function assess(
  pairs: DatedPair[],
  eligible: number,
  start: string,
  end: string,
  calendar = true,
) {
  const ordered = [...pairs].sort((a, b) => a.day.localeCompare(b.day));
  const split = shiftDay(
    start,
    Math.floor((Date.parse(end) - Date.parse(start)) / 172800000),
  );
  const a = ordered.filter((p) => p.day <= split),
    b = ordered.filter((p) => p.day > split);
  const r = pearson(ordered),
    rho = spearman(ordered),
    early = spearman(a),
    late = spearman(b);
  const coverage = eligible ? ordered.length / eligible : 0;
  // First differences are a sensitivity check, not an independence correction.
  const changes = ordered.slice(1).flatMap((p, i) => {
    const prior = ordered[i];
    return p.day > prior.day && (!calendar || p.day === shiftDay(prior.day, 1))
      ? [{ x: p.x - prior.x, y: p.y - prior.y }]
      : [];
  });
  const difference = pearson(changes);
  const stable =
    finite(rho) &&
    finite(early) &&
    finite(late) &&
    a.length >= discoveryPolicy.minHalfPairs &&
    b.length >= discoveryPolicy.minHalfPairs &&
    Math.sign(rho) === Math.sign(early) &&
    Math.sign(rho) === Math.sign(late) &&
    Math.min(Math.abs(early), Math.abs(late)) >= discoveryPolicy.minHalfEffect;
  const trendSensitive =
    !finite(difference) ||
    !finite(rho) ||
    Math.sign(difference) !== Math.sign(rho) ||
    Math.abs(difference) < 0.15;
  const reasons: string[] = [];
  if (ordered.length < discoveryPolicy.minPairs)
    reasons.push("insufficient_pairs");
  if (coverage < discoveryPolicy.minCoverage) reasons.push("low_coverage");
  if (!finite(rho) || !finite(r)) reasons.push("undefined_coefficient");
  else if (Math.abs(rho) < discoveryPolicy.minEffect)
    reasons.push("weak_effect");
  else if (Math.sign(r) !== Math.sign(rho)) reasons.push("method_disagreement");
  if (!stable) reasons.push("unstable_temporal_halves");
  if (trendSensitive) reasons.push("trend_sensitive_or_unverified");
  const score =
    !reasons.length &&
    finite(rho) &&
    finite(early) &&
    finite(late) &&
    finite(difference)
      ? Math.min(
          Math.abs(rho),
          Math.abs(early),
          Math.abs(late),
          Math.abs(difference),
        ) *
        coverage *
        Math.sqrt(Math.min(1, ordered.length / 60))
      : null;
  return {
    pearson: r,
    spearman: rho,
    pairedSamples: ordered.length,
    eligibleSamples: eligible,
    coverage,
    temporal: {
      split,
      early: { samples: a.length, spearman: early },
      late: { samples: b.length, spearman: late },
    },
    firstDifferences: { samples: changes.length, pearson: difference },
    score,
    reasons,
  };
}
