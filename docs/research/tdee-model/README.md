# Personalized energy expenditure model

**Status:** Research proposal (2026-12-22). Not implemented, validated, deployed or intended as medical advice.

## Objective

Use longitudinal, account-scoped nutrition, body and activity records to estimate a person's total daily energy expenditure (TDEE) and its uncertainty. The model should learn from observed changes over time rather than relying solely on population-level equations or a fixed activity multiplier.

The first useful output is an estimated maintenance energy range, not a prescribed intake or a claim that the model can measure metabolism directly. Later, the estimate may inform decisions across maintenance, muscle-gain and fat-loss phases; it must not automatically set an energy deficit or change nutrition targets.

## Available inputs and candidate features

| Domain | Input | Role |
| --- | --- | --- |
| Nutrition | Daily recorded energy (kcal), completion status, estimate flags, revisions | Energy input and measurement quality |
| Body | Timestamped weight observations | Observed outcome; derive a latent weight trend |
| Movement | Daily step count and coverage | Proxy for everyday physical activity |
| Training | Resistance-training session start/end, duration and frequency | Proxy for training load |
| Activity | Other sport sessions, where available | Additional activity beyond steps and strength training |
| Calendar / places | Optional weekday, work or activity-context categories | Potential modifiers; only with permission and adequate coverage |

Use recorded historical values and account-local calendar dates. Do not reconstruct historical intake from current goals. Preserve the difference between recorded zero, partial coverage and missing observations. Deduplicate overlapping providers and sessions; do not assume that session duration equals active exercise time. Discover actual metric availability and authorization using the [semantic analytics contracts](../../semantic-analytics.md) and [MCP connector](../../mcp-connector.md). Feature names above are conceptual, not promises of currently exposed metric IDs.

## Model progression

### M0 — descriptive baseline

- Plot daily intake and weight, rolling 7-day means, and a robust multi-week weight trend.
- Estimate maintenance on a sufficiently complete window from the observed energy intake and trend, using a transparent, explicitly uncertain energy-to-weight conversion.
- Report coverage, the observation window and sensitivity to the conversion assumption. Do not interpret short-term changes as fat or muscle changes.
- Compare against a simple static maintenance baseline. This stage should remain available as a fallback.

### M1 — personalized activity model

A candidate additive energy model, in kcal/day:

```text
TDEE[t] = baseline[t]
        + beta_steps * (steps[t] / 1000)
        + beta_training * training_minutes[t]
        + beta_other * other_activity[t]
        + error[t]
```

Begin with a constant or slowly varying baseline and only steps and training duration. Center features on the training-window mean for numerical stability; report coefficients in documented units. Optional features should be introduced only when there is enough independent variation and demonstrated out-of-sample benefit. Workdays, school days, rest days and holidays may provide useful natural variation, but correlation is not causal evidence.

Fit parameters with regularization or informative priors. Steps and training may overlap or covary; avoid double counting and do not interpret the learned coefficients as measured exercise calories.

### M2 — Bayesian state-space model (candidate)

Separate a latent tissue/long-term weight trend from noisy observed scale readings. A simplified conceptual model is:

```text
observed_weight[t] = latent_weight[t] + transient_weight[t] + measurement_noise[t]
latent_weight[t+1] = latent_weight[t] + (intake_true[t] - TDEE[t]) / energy_density[t]
baseline[t+1] = baseline[t] + slow_drift[t]
```

Here, transient weight captures short-term water, glycogen, gut content and correlated observation noise; `intake_true` is uncertain rather than necessarily equal to logged intake. Energy density is a simplifying assumption and can vary with tissue composition. Do not fit unrestricted intake bias, energy density, baseline drift and activity effects simultaneously: they are weakly identifiable from these data alone. Use constrained priors, sensitivity analysis and model comparison. Bayesian credible intervals (or predictive intervals, depending on the output) must reflect these limitations; they are not proof of calibration.

Evaluate robustness to missing measurements, outliers, phase transitions and changes in activity. A substantial change in intake or training can provide additional information, but should not be induced merely to collect data.

## Data maturity and roadmap

Time thresholds are practical research milestones, not statistically guaranteed sample-size requirements; count usable days, not simply elapsed days. Daily observations are autocorrelated.

| Usable history | Approximate observations | Target milestone |
| --- | ---: | --- |
| 1 month | 30 | M0 baseline, completeness and trend quality checks |
| 2 months | 60 | Compare rolling windows; evaluate baseline stability |
| 3 months | 90 | First regularized M1 fit; exploratory activity coefficients |
| 6 months | 180 | Compare M0/M1/M2 with chronological validation; report uncertainty if supported |
| 12 months | 365 | Assess longer-term drift, seasonal variation and phase-specific performance |

The preferred timing is to build the baseline early, develop the personalized model around three months and evaluate the richer model around six months. Keep it in research status until it demonstrably improves on the simpler alternatives. A mature dataset before a change in nutrition phase is useful, but a phase transition also changes the model's conditions; it requires fresh calibration.

## Validation and release gates

1. **Data quality:** inspect coverage, timestamp alignment, duplicate records, completeness and outlier handling. Use robust methods rather than deleting inconvenient days. Document systematic logging bias as a remaining limitation; smoothing cannot remove it.
2. **Chronological backtesting:** use rolling-origin splits with withheld future windows; do not shuffle rows or use future observations to construct past predictions. Fit parameters and preprocessing only on each training window.
3. **Baselines:** compare against a static maintenance estimate and M0. Evaluate predicted weekly weight trends, error (MAE/bias), interval coverage and stability across different activity profiles; observed weight is a proxy, not ground-truth TDEE.
4. **Identifiability:** inspect feature correlations, parameter uncertainty, sensitivity to energy-density assumptions and model drift. If additional features do not improve validation or remain poorly identified, retain the simpler model.
5. **User-facing acceptance:** present a range, model version, history window, usable observation count, coverage, last calibration date and limitations. Suppress unsupported activity effects, forecasts and automated recommendations. Allow re-estimation when historical entries change.
6. **Security and persistence:** keep derived outputs account-scoped and private, respect live domain grants, and avoid storing or exposing raw personal records in research fixtures, Git or public pages. Version any persisted models and invalidate results after relevant edits/deletions or access revocation.

## Non-goals

- Diagnosing metabolic conditions or inferring hormone levels.
- Estimating exact body composition from scale data.
- Automatically prescribing calorie targets, weight-loss rates or aggressive energy deficits.
- Claiming that low prediction error establishes a uniquely correct TDEE or causal training effect.

This document is a research track, not an implementation checkpoint. Any production work requires source/schema verification, synthetic or appropriately protected test fixtures, and the repository's normal [roadmap and acceptance process](../../roadmap/README.md).
