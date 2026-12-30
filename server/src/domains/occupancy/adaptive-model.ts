// Experimental estimates of physical attendance, not forecasts of MySports.
export const adaptiveModelVersion = "experimental-v1";
const minute = 60_000;
const horizon = 5 * 60 * minute;
const maxAge = 10 * minute;
export type Sample = { sampledAt: number; percentage: number };
export type Frame = { at: number; capacity: number; samples: Sample[] };
export type Label = Frame & { people: number; visitStartedAt: number };
const count = (p: number, capacity: number) =>
  p === 5 ? capacity * 0.02 : (p * capacity) / 100;
const candidates = [
  { id: "raw", scale: 1, prior: 1 },
  { id: "scale-40", scale: 0.4, prior: 1 },
  { id: "scale-60", scale: 0.6, prior: 3 },
  { id: "scale-80", scale: 0.8, prior: 2 },
  ...[120, 130].flatMap((timer) =>
    [60, 80, 100].map((mean) => ({
      id: `cohort-${timer}-${mean}`,
      timer,
      mean,
      scale: mean / timer,
      prior: 1,
    })),
  ),
];
type Cohort = { at: number; people: number };
function cohortEstimate(
  samples: Sample[],
  capacity: number,
  at: number,
  timer: number,
  mean: number,
) {
  // A causal approximate timer inversion. Positive residuals are inferred arrivals;
  // unexplained decreases remove oldest cohorts first. Missing data restarts the
  // reconstruction, so this is not an identification of individual check-ins.
  let cohorts: Cohort[] = [];
  let previous: number | undefined;
  let coverageStart = at;
  for (const sample of samples) {
    const t = sample.sampledAt;
    const target = count(sample.percentage, capacity);
    if (
      previous === undefined ||
      t - previous > 15 * minute ||
      sample.percentage >= 100
    ) {
      coverageStart = t;
      cohorts = Array.from({ length: 12 }, (_, i) => ({
        at: t - (timer * minute * (11.5 - i)) / 12,
        people: target / 12,
      }));
    } else {
      cohorts = cohorts.filter((c) => t - c.at < timer * minute);
      const total = cohorts.reduce((sum, c) => sum + c.people, 0);
      if (target > total) cohorts.push({ at: t, people: target - total });
      else {
        let excess = total - target;
        while (excess > 1e-8 && cohorts.length) {
          const c = cohorts[0];
          const removed = Math.min(c.people, excess);
          c.people -= removed;
          excess -= removed;
          if (c.people < 1e-8) cohorts.shift();
        }
      }
    }
    previous = t;
  }
  if (at - coverageStart < timer * minute) return null;
  // Weibull shape 2, mean in minutes. This is a candidate assumption, not fitted dwell times.
  return cohorts.reduce(
    (sum, c) =>
      sum +
      c.people *
        Math.exp((-Math.PI / 4) * ((at - c.at) / (mean * minute)) ** 2),
    0,
  );
}
function features(frame: Frame) {
  if (!Number.isFinite(frame.at) || frame.capacity <= 0) return null;
  const samples = frame.samples
    .filter(
      (s) =>
        Number.isFinite(s.sampledAt) &&
        s.sampledAt <= frame.at &&
        s.sampledAt >= frame.at - horizon &&
        Number.isFinite(s.percentage) &&
        s.percentage >= 0 &&
        s.percentage <= 100,
    )
    .sort((a, b) => a.sampledAt - b.sampledAt);
  const latest = samples.at(-1);
  if (!latest || frame.at - latest.sampledAt > maxAge) return null;
  const reported = count(latest.percentage, frame.capacity);
  const predictions = candidates.map((c) =>
    "timer" in c && c.timer !== undefined && c.mean !== undefined
      ? (cohortEstimate(samples, frame.capacity, frame.at, c.timer, c.mean) ??
        reported * c.scale)
      : reported * c.scale,
  );
  return {
    predictions,
    reported,
    sampledAt: latest.sampledAt,
    censored: latest.percentage === 5 || latest.percentage >= 100,
  };
}
type Features = NonNullable<ReturnType<typeof features>>;
const initialWeights = () =>
  candidates.map(
    (c) => c.prior / candidates.reduce((sum, m) => sum + m.prior, 0),
  );
function weighted(values: number[], weights: number[]) {
  return values.reduce((sum, x, i) => sum + x * weights[i], 0);
}
function update(
  weights: number[],
  predictions: number[],
  actual: number,
  strength: number,
) {
  // Bounded robust loss, and a small prior mixture prevents a few labels from
  // permanently eliminating a candidate.
  const next = weights.map(
    (w, i) =>
      w *
      Math.exp(
        -0.32 * strength * Math.min(12, Math.abs(predictions[i] - actual)),
      ),
  );
  const sum = next.reduce((a, b) => a + b, 0);
  const prior = initialWeights();
  return next.map((w, i) => (0.98 * w) / sum + 0.02 * prior[i]);
}
type Anchor = { at: number; residual: number };
function adjustment(at: number, anchor: Anchor | null) {
  return anchor && at >= anchor.at && at - anchor.at <= 120 * minute
    ? anchor.residual * 0.85 * Math.exp(-(at - anchor.at) / (30 * minute))
    : 0;
}
function predict(
  f: Features,
  weights: number[],
  at: number,
  anchor: Anchor | null,
) {
  return Math.max(0, weighted(f.predictions, weights) + adjustment(at, anchor));
}
function scores(errors: number[]) {
  return errors.length
    ? {
        count: errors.length,
        mae: errors.reduce((sum, e) => sum + Math.abs(e), 0) / errors.length,
        bias: errors.reduce((sum, e) => sum + e, 0) / errors.length,
      }
    : null;
}
export function adaptiveOccupancy(frame: Frame, labels: Label[]) {
  const current = features(frame);
  let weights = initialWeights();
  let anchor: Anchor | null = null;
  const errors: number[] = [],
    providerErrors: number[] = [];
  const visits = new Set<number>();
  const comparisons: {
    at: number;
    actual: number;
    estimated: number;
    reported: number;
  }[] = [];
  // Only past labels on the same display scale. Replay is deterministic and
  // evaluates each observation before that label can influence the estimator.
  for (const label of [...labels].sort((a, b) => a.at - b.at)) {
    if (
      label.at >= frame.at ||
      label.capacity !== frame.capacity ||
      !Number.isInteger(label.people) ||
      label.people < 1
    )
      continue;
    const f = features(label);
    if (!f) continue;
    const estimated = predict(f, weights, label.at, anchor);
    errors.push(estimated - label.people);
    providerErrors.push(f.reported - label.people);
    comparisons.push({
      at: label.at,
      actual: label.people,
      estimated,
      reported: f.reported,
    });
    const strength = visits.has(label.visitStartedAt) ? 0.35 : 1;
    visits.add(label.visitStartedAt);
    weights = update(weights, f.predictions, label.people, strength);
    anchor = {
      at: label.at,
      residual: label.people - weighted(f.predictions, weights),
    };
  }
  const score = scores(errors);
  const providerScore = scores(providerErrors);
  const estimate = current ? predict(current, weights, frame.at, anchor) : null;
  const spread =
    current && estimate !== null
      ? Math.sqrt(
          weighted(
            current.predictions.map(
              (x) => (x - weighted(current.predictions, weights)) ** 2,
            ),
            weights,
          ),
        )
      : 0;
  // Heuristic uncertainty, not a statistically calibrated confidence interval.
  const radius = Math.max(
    2,
    1.5 * (score?.mae ?? 2.5),
    1.5 * spread,
    visits.size < 3 ? 3 : 0,
    current?.censored ? 4 : 0,
  );
  return {
    version: adaptiveModelVersion,
    estimatedPeople: estimate,
    plausibleRange:
      estimate === null
        ? null
        : {
            low: Math.max(0, Math.floor(estimate - radius)),
            high: Math.ceil(estimate + radius),
          },
    // Steady-state share of the provider's figure that is actually present. It
    // puts forecasts on the scale of the estimate, without its recent anchor.
    peopleScale: weighted(
      candidates.map((c) => c.scale),
      weights,
    ),
    sampledAt: current?.sampledAt ?? null,
    observations: errors.length,
    visits: visits.size,
    evaluation: {
      method: "chronological-replay" as const,
      model: score,
      provider: providerScore,
    },
    weights: candidates.map((c, i) => ({ id: c.id, weight: weights[i] })),
    comparisons: comparisons.slice(-20),
  };
}
