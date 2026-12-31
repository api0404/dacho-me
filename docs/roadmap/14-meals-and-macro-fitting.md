# 14 — Meals and suggestions

**Status:** Meals deployed with `770dfdc`, suggestions with `9d26914`; snack rules implemented and verified locally  
**Priority:** P2  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** none. Uses the existing nutrition schema, write receipts and MCP tool contract.

## Objective

Answer "What should I eat?": pick a saved meal, adjust it slightly, fill the rest of the day with snacks, and log it in one step. Everything is calculated in code, without a model. The first version stretched one meal to fill the day. That is replaced.

The current behavior is described in [Food discovery](../food-discovery.md#meals), the tools in [MCP connector](../mcp-connector.md).

## Decisions

1. **A meal is a template, not a food.** Logging creates one normal `nutrition.entries` row per food. Corrections, history, micronutrients and food statistics work without changes.
2. **Meals reference foods live.** Macros are not copied into the meal.
3. **A plan is a free list.** Changes before logging never touch the saved meal unless the person updates it or saves a variant.
4. **Good enough is enough.** Among plans within the tolerance, habit and effort decide, not the last calorie.
5. **Suggesting never writes.** The person or assistant sees the amounts before anything is logged.
6. **One implementation** for the web app and MCP.
7. **An excluded food excludes its meals.** A meal without one of its ingredients would be another meal.
8. **Recently eaten ranks lower.** Frequency raises a meal; one from the last days steps back for variety.
9. **A snack has its own portion.** It is saved with the food and not derived from logged amounts, because the same food can be a meal.
10. **As few snacks as needed.** Up to three and one drink. A second meal is only tried when one with snacks is more than 100 kcal short.
11. **No calories left, no plan.** The answer says so instead of showing the least bad meal.

## Where things are

| Part | Place |
| --- | --- |
| Schema | `0055-meals.sql`, `0057-meal-suggestions.sql` (`foods.snack`, `meals.effort`, `entries.meal_id`), `0058-snack-portions.sql` (`foods.snack_minimum`, `foods.snack_maximum`) |
| Amounts, tolerance, ranges, macro type (shared with the web app) | `server/src/domains/nutrition/meal-fit.ts` |
| Combining meals and snacks, ranking | `server/src/domains/nutrition/meal-plan.ts` |
| Target, habits, adjusting, logging | `server/src/domains/nutrition/meal-plans.ts` |
| Saving meals | `server/src/domains/nutrition/meals.ts` |
| REST | `/nutrition/meals`, `/nutrition/plans/suggest`, `/nutrition/plans/adjust`, `/nutrition/plans/log` |
| MCP | `get_meals`, `suggest_meals`, `save_meal`, `log_meal` in `meal-tools.ts` |
| Web app | `MealSuggestions.vue`, `PlanSheet.vue`, `PlanView.vue`, `MealsView.vue`, `MealEditor.vue`, `plans.ts` |

## Acceptance criteria

- [x] With 10 meals and 10 snacks a suggestion takes under 300 ms.
- [x] Snack portions, snacks per plan, two meals, no calories left and locked foods each have a test named after the rule.
- [x] Tests cover locks, exclusions, meals still to come, planned calories, duplicate snacks, too few good plans, and retried or failed logging.
- [x] No amount is outside its limits or off its step, and the same input gives the same result.
- [x] Existing meals and entries keep working, and the previous release runs on the new schema.
- [x] Deleting a meal keeps its entries and only clears their link.
- [x] Another account can neither read, suggest, log nor reference foods of a meal.
- [x] The web app works at 320, 390, 800 and 1280 px.

## Out of scope

- Pantry, shopping list, prices
- Weekly plans
- Recipes with cooking steps or photos
- Fitting for vitamins and minerals
- Learning limits from history
- Detecting meals automatically

## Verification and handoff

```sh
npm run check && npm run lint && npm run build
npm test
DACHO_TEST_POSTGRES_URL=… npm --prefix server run test:postgres
npm --prefix client run test:browser -- nutrition-smoke.mjs meals-browser.mjs
```

This repository is public. Use synthetic foods and targets in tests, fixtures and screenshots, never exported personal records.

## Checkpoint

**2026-12-31, on top of `9d26914`:** the snack rules. This checkpoint was written before the release; see the release workflow for deployment.

| Check, local with synthetic data | Result |
| --- | --- |
| `npm run check`, `npm run lint`, server and client build | passed |
| `npm test` | 232 server and 164 client tests passed |
| `test:postgres` on a disposable PostgreSQL 16 | 176 passed, 1 skipped |
| `test:browser`, all 37 scripts | passed; meal screens checked at 320, 390, 800 and 1280 px |
| Meal, food and account deletion tests of `9d26914` with migration 0058 | 24 passed |
| `POST /nutrition/plans/suggest` with 10 meals of 6 flexible foods, 10 snacks and 3,600 entries | median 76 ms, at most 190 ms; with a larger target and many pairs median 115 ms, at most 162 ms |

A plan now has `meals` instead of one `mealId` and `effort`, and each item has its `mealId`. A web app that was open during the update logs a plan without its meal link until it is reloaded.

**2026-12-31, on top of `770dfdc`:** the suggestions replace the first fitting. Deployed with `9d26914`.

Verification, all local with synthetic data:

| Check | Result |
| --- | --- |
| `npm run check`, `npm run lint`, `npm run build` | passed |
| `npm test` | 228 server and 163 client tests passed |
| `test:postgres` on a disposable PostgreSQL 16 | 173 passed, 1 skipped |
| `test:browser`, all scripts | passed; three failed in the full run and passed after their fixes, together with the other nutrition scripts |
| Meal, food and account deletion tests of `770dfdc` with migration 0057 | 19 passed |
| `POST /nutrition/plans/suggest` with 10 meals of 6 flexible foods, 10 snacks and 3,600 entries | median 26 ms, at most 75 ms |

Open points:

- Meals logged before migration 0057 have no link, so habits count from the first logging after it.
- Copying production data with `sync-dev.mjs` needs 0057 on both sides, because the new columns are required.
- Not tested on a physical phone, or with a live MCP client or Notion inbox.
