# 14 — Meals and macro fitting

**Status:** Implemented and verified locally; not deployed  
**Priority:** P2  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Reviewed source:** [`0d19b5a`](https://github.com/api0404/dacho-me/commit/0d19b5a0503674a825e616aada1b04d4cb59b69b) (2026-12-31)  
**Prerequisites:** none. Uses the existing nutrition schema, write receipts and MCP tool contract.

## Objective

Save a combination of foods as a reusable meal, scale its amounts to what is left of the day, and log it in one step. The amounts are calculated in code, without a model.

Typical flow: open a saved meal, choose "All that is left" or a share of it, adjust an amount if needed, log.

This is the "recipes and reusable meals" follow-up named in [food-discovery.md](../food-discovery.md#implementation-scope).

## Required context

- [Repository guide](../../AGENTS.md) and [developer guide](../development.md)
- [Food discovery](../food-discovery.md) and [MCP connector](../mcp-connector.md)
- `server/src/domains/nutrition/`: `data.ts`, `queries.ts`, `routes.ts`, `mcp-tools.ts`
- `server/src/domains/integrations/postgres-receipt.ts`
- `client/src/features/nutrition/`: `NutritionTracker.vue`, `FoodAmount.vue`, `log-amount.ts`, `types.ts`

Recheck HEAD before you start. The migration number and line references may have moved.

## Decisions

1. **A meal is a template, not a food.** Logging creates one normal `nutrition.entries` row per ingredient. Corrections, history, micronutrients and food statistics keep working without changes.
2. **Meals reference foods live.** Macros are not copied into the meal. A corrected food profile changes the next fit, never a logged entry.
3. **Every ingredient has a rule: `fixed`, `flexible` or `follows`.** Without limits the result can match the macros and still be inedible.
4. **Calories come first,** then protein, then carbs and fat.
5. **Fitting never writes.** The person or assistant sees the amounts before anything is logged.
6. **One implementation.** The web app and MCP both use the server's fitting module, so they always agree.

## Data model

Next free migration, currently `server/migrations/0055-meals.sql`. Additive only, so a rollback to the previous release stays possible.

```sql
CREATE TABLE nutrition.meals (
  user_id text NOT NULL REFERENCES identity."user" (id) ON DELETE CASCADE,
  id text NOT NULL,
  name text NOT NULL,
  notes text NOT NULL DEFAULT '',
  revision text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  updated_at timestamptz NOT NULL DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id,id)
);

-- quantity, minimum, maximum and step are in the unit of the food (g or ml).
CREATE TABLE nutrition.meal_items (
  user_id text NOT NULL,
  meal_id text NOT NULL,
  position integer NOT NULL CHECK (position >= 0),
  food_id text NOT NULL,
  unit text NOT NULL CHECK (unit IN ('g','ml')),
  quantity double precision NOT NULL CHECK (quantity > 0 AND quantity <= 100000),
  mode text NOT NULL CHECK (mode IN ('fixed','flexible','follows')),
  minimum double precision,
  maximum double precision,
  step double precision,
  follows integer,
  PRIMARY KEY (user_id,meal_id,position),
  FOREIGN KEY (user_id,meal_id) REFERENCES nutrition.meals (user_id,id) ON DELETE CASCADE,
  FOREIGN KEY (user_id,food_id) REFERENCES nutrition.foods (user_id,id) DEFERRABLE INITIALLY DEFERRED,
  CHECK (CASE mode
    WHEN 'flexible' THEN minimum IS NOT NULL AND maximum IS NOT NULL AND step IS NOT NULL
      AND minimum >= 0 AND maximum > minimum AND step > 0 AND follows IS NULL
    WHEN 'follows' THEN follows IS NOT NULL AND follows <> position
      AND minimum IS NULL AND maximum IS NULL AND step IS NULL
    ELSE minimum IS NULL AND maximum IS NULL AND step IS NULL AND follows IS NULL
  END)
);

CREATE INDEX nutrition_meal_items_food ON nutrition.meal_items (user_id,food_id);
```

Validate in the service, not only in SQL:

- 1 to 20 ingredients, at most 6 of them `flexible`.
- `follows` points to a `flexible` ingredient of the same meal. No chains.
- `quantity` of a flexible ingredient lies between `minimum` and `maximum`.
- Every food belongs to the account, has a unit and all four macro values.
- The same food may appear more than once.

`unit` is the food's unit when the meal was saved. If the food changes between g and ml, the meal can still be opened, but fitting and logging return 422 and name the ingredient until its amount is saved again. Do not convert between mass and volume.

## Ingredient rules

| Mode | Meaning | Example |
| --- | --- | --- |
| `fixed` | Always the saved amount | One 400 g pack of minced meat |
| `flexible` | Free between minimum and maximum, in steps | Rice, 100–300 g in steps of 10 |
| `follows` | Keeps its ratio to a flexible ingredient | Soy sauce follows honey |

Defaults when a meal is created from logged food:

- All ingredients start as `flexible`, with 50% to 150% of the amount.
- Step: `amountPerPiece` if the food has one and the entry was logged in pieces. Otherwise 1 up to 60 g/ml, 5 up to 200, 10 up to 600, 50 above.
- Round minimum and maximum to the step. Keep the saved amount inside the range.
- With more than 6 ingredients, the 6 with the most calories are `flexible` and the others `fixed`.

`follows` amounts are not rounded to a step. Round them to 1 g/ml, or to 0.1 below 10, and calculate the final totals from the rounded amounts.

## Fitting

New pure module `server/src/domains/nutrition/meal-fit.ts`, without database access.

### Target

- Default: `remaining` of the chosen day from `readNutritionDayBalance`, multiplied by `share` (0.05–1, default 1).
- Alternative: explicit `kcal`, `protein`, `carbs` and `fat`.
- Set negative remaining macros to 0. If no calories are left, return `no_calories_left` and the saved amounts without a fit.

### Method

Search over the allowed steps, starting from the saved amounts. In each round, try to move every single flexible ingredient and every pair by ±1, 2, 4, 8 or 16 steps, and take the best move. Stop when nothing improves. It is deterministic, needs no solver dependency and no separate rounding.

```ts
type Macro = "kcal" | "protein" | "carbs" | "fat";
type Values = Record<Macro, number>;
export type FitItem = {
  /** Per 100 g or ml. */
  macros: Values;
  quantity: number;
} & (
  | { mode: "fixed" }
  | { mode: "flexible"; minimum: number; maximum: number; step: number }
  | { mode: "follows"; follows: number }
);

const keys = ["kcal", "protein", "carbs", "fat"] as const;
// Deviations are compared in calories. Too much protein matters least.
const energy: Values = { kcal: 1, protein: 4, carbs: 4, fat: 9 };
const below: Values = { kcal: 6, protein: 3, carbs: 1, fat: 1 };
const above: Values = { kcal: 6, protein: 0.5, carbs: 1, fat: 2 };
/** Small pull towards the saved recipe, decides between equally good results. */
const keepRecipe = 0.0004;
const jumps = [-16, -8, -4, -2, -1, 1, 2, 4, 8, 16];

export function fitMeal(items: FitItem[], target: Values) {
  const free = items.flatMap((item, index) =>
    item.mode === "flexible" ? [{ ...item, index }] : [],
  );
  const quantities = (chosen: number[]) =>
    items.map((item, index) => {
      if (item.mode === "fixed") return item.quantity;
      const lead = item.mode === "follows" ? item.follows : index;
      const at = free.findIndex((entry) => entry.index === lead);
      return item.mode === "follows"
        ? (item.quantity * chosen[at]) / free[at].quantity
        : chosen[at];
    });
  const totals = (amounts: number[]) =>
    Object.fromEntries(
      keys.map((key) => [
        key,
        items.reduce(
          (sum, item, index) => sum + (item.macros[key] * amounts[index]) / 100,
          0,
        ),
      ]),
    ) as Values;
  const scale = Math.max(target.kcal, 200);
  const cost = (chosen: number[]) => {
    const sums = totals(quantities(chosen));
    let result = 0;
    for (const key of keys) {
      const off = ((sums[key] - target[key]) * energy[key]) / scale;
      result += (off < 0 ? below : above)[key] * off * off;
    }
    free.forEach((item, at) => {
      const moved =
        (chosen[at] - item.quantity) / (item.maximum - item.minimum);
      result += keepRecipe * moved * moved;
    });
    return result;
  };

  let chosen = free.map((item) => {
    const steps = Math.floor((item.maximum - item.minimum) / item.step + 1e-9);
    const start = Math.round((item.quantity - item.minimum) / item.step);
    return item.minimum + Math.min(steps, Math.max(0, start)) * item.step;
  });
  let best = cost(chosen);
  for (let round = 0; round < 200; round++) {
    let next: number[] | undefined;
    const attempt = (moves: [at: number, steps: number][]) => {
      const candidate = [...chosen];
      for (const [at, steps] of moves) {
        candidate[at] += steps * free[at].step;
        if (
          candidate[at] < free[at].minimum - 1e-9 ||
          candidate[at] > free[at].maximum + 1e-9
        )
          return;
      }
      const value = cost(candidate);
      if (value < best - 1e-12) {
        best = value;
        next = candidate;
      }
    };
    for (let at = 0; at < free.length; at++)
      for (const steps of jumps) {
        attempt([[at, steps]]);
        for (let other = at + 1; other < free.length; other++)
          for (const more of jumps)
            attempt([
              [at, steps],
              [other, more],
            ]);
      }
    if (!next) break;
    chosen = next;
  }
  const amounts = quantities(chosen);
  return { amounts, totals: totals(amounts), cost: best };
}
```

The result is very close to the optimum, not guaranteed to be the optimum. Compared with brute force during planning, 9 of 300 random meals with three flexible ingredients were not optimal. For the yogurt bowl below, the totals differed from the optimum by less than 3 kcal and 1 g per macro. Do not claim an exact solution in code comments or UI text.

### Result

`status` describes the calories only:

- `fits`: within 50 kcal or 3% of the target, whichever is larger.
- `below`: every useful ingredient is at its maximum, or the limits do not allow more.
- `above`: the fixed ingredients and minimums already exceed the target.
- `no_calories_left`: see above.

Return the difference for all four macros and list the ingredients that ended at their minimum or maximum. Never hide a poor fit. If the fixed ingredients alone exceed the target, name them.

### Reference results

Use these as unit tests. They are synthetic generic values, not personal data. Macros are per 100 g/ml in the order kcal / protein / carbs / fat.

**Yogurt bowl**

| Ingredient | Macros | Saved | Rule |
| --- | --- | --- | --- |
| Greek yogurt 2% | 75 / 9.8 / 4.5 / 2 | 500 | flexible 300–1000, step 10 |
| Mango | 60 / 0.8 / 13.4 / 0.4 | 400 | flexible 200–600, step 10 |
| Honey | 304 / 0.3 / 82 / 0 | 45 | flexible 0–80, step 5 |
| Orange juice | 45 / 0.7 / 10.3 / 0.1 | 500 | flexible 0–1000, step 50 |

**Rice pan**

| Ingredient | Macros | Saved | Rule |
| --- | --- | --- | --- |
| Minced beef, 25% fat | 294 / 18 / 0 / 25 | 400 | fixed |
| Rice, dry | 360 / 7 / 80 / 0.7 | 200 | flexible 100–300, step 10 |
| Honey | 304 / 0.3 / 82 / 0 | 40 | flexible 20–60, step 5 |
| Soy sauce | 66 / 6.3 / 5.47 / 0.88 | 45 | follows honey |
| Egg | 143 / 12.6 / 0.7 / 9.5 | 100 | flexible 0–200, step 50 |

| Meal | Target | Amounts | Totals | Status |
| --- | --- | --- | --- | --- |
| Bowl | 1500 / 80 / 240 / 24 | 830, 600, 45, 850 | 1501.8 / 92.2 / 242.2 / 19.9 | `fits` |
| Bowl | 3500 / 180 / 500 / 80 | 1000, 600, 80, 1000 | 1803.2 / 110.0 / 294.0 / 23.4 | `below` |
| Pan | 2000 / 90 / 200 / 100 | 400, 190, 40, 45, 0 | 2011.3 / 88.3 / 187.3 / 101.7 | `fits` |
| Pan | 2400 / 110 / 260 / 105 | 400, 280, 40, 45, 50 | 2406.8 / 100.9 / 259.6 / 107.1 | `fits` |
| Pan | 1000 / 60 / 120 / 30 | 400, 100, 20, 22.5, 0 | 1611.7 / 80.5 / 97.6 / 100.9 | `above` |

Totals in the table are calculated before `follows` amounts are rounded.

In the planning prototype, a meal with four flexible ingredients took about 10 ms and one with six about 35 ms on average, with single runs up to about 160 ms. This is why the limit is 6. The function is synchronous: when several meals are fitted in one request, yield to the event loop between them.

## Service and REST

New `server/src/domains/nutrition/meals.ts` for reading, saving, deleting, fitting and logging. All writes go through `changeNutrition`.

| Route | Behavior |
| --- | --- |
| `GET /nutrition/meals` | All meals with ingredients, food names, current macros and totals of the saved amounts |
| `POST /nutrition/meals` | Create |
| `PUT /nutrition/meals/:id` | Replace name, notes and all ingredients; requires `revision`, otherwise 409 |
| `DELETE /nutrition/meals/:id?revision=` | Delete the template; logged entries stay |
| `POST /nutrition/meals/:id/fit` | `{ day?, share? }` or `{ target }`; writes nothing |
| `POST /nutrition/meals/:id/log` | `{ requestId, day, time?, items: [{ position, quantity }] }` |

Logging rules:

- Log exactly the amounts from the request. Never fit again on the server while logging.
- All entries are saved in one transaction, or none.
- Wrap the write in `postgresWriteReceipt` with its own operation name, inside `changeNutrition` to keep the existing lock order. A retry with the same `requestId` returns the first result. Different details return 409.
- Create the entries with `createEntry` and a new booking ID each.
- An amount of 0 skips the ingredient. At least one amount must be above 0.
- REST uses `eatenNow` like Quick add. MCP passes `consumedAt`, and an omitted time stays unknown.
- Return the entries and the new day balance.

## MCP tools

| Tool | Scope | Purpose |
| --- | --- | --- |
| `get_meals` | `nutrition:read` | List or search meals with ingredients, rules and revision |
| `fit_meals` | `nutrition:read` | Fit selected meals, or up to 10 matching a query or most recently updated; best fit first |
| `save_meal` | `nutrition:write` | Create, update or delete, as a discriminated `change` like `save_nutrition_food` |
| `log_meal` | `nutrition:write` | Log a meal with given amounts in one transaction |

- "What fits today?" needs one call (`fit_meals`), logging the answer a second one.
- `fit_meals` returns `position`, `foodId`, name, quantity and unit for each ingredient, so that its result can be passed to `log_meal` unchanged.
- `save_meal` accepts `entryIds` as an alternative to ingredients, to save logged food as a meal in one call.
- Follow the existing conventions: Zod input and output schemas, `requestId`, revisions, read and write hints, `withAccountWrite` and `recordsChanged`.
- Descriptions must say that amounts are suggestions and that nothing shows whether an ingredient is at home.
- Check that the tools also work through the Notion Command Inbox and update `server/src/domains/notion/guide.ts` if it lists tools.

## Web app

English labels, existing components and shared formatters.

**Meals tab** in Nutrition, between Today and History (`#meals`). `PageTabs` already scrolls horizontally; check five tabs at 320 px.

- List: name, calories and macros of the saved amounts.
- Empty state: one sentence and a link to today's log.

**Meal view**

- Target selector: All that is left, 75%, 50%, 25%, As saved. Show the target calories next to it.
- Ingredients with the fitted amount. The saved amount appears next to it if it differs.
- Each amount can be changed. Totals and what is left afterwards update at once. A changed amount is kept until the target changes or the person chooses Fit again.
- State a poor fit in plain words, for example "620 kcal above your target. Minced beef alone has 1,176 kcal."
- "Log meal" shows Undo afterwards. Undo deletes exactly the entries that were created, using their revisions.

**Editor**

- Name, notes and ingredients from the personal catalog, with the existing food search.
- Rule per ingredient: "Always this amount", "Between … and …", "Scales with …".
- Warn before leaving with unsaved changes.

**Save from today:** "Save as meal" on the list of logged food opens a selection of the day's entries and then the editor with the defaults above. Entries without a food profile cannot be selected and say why.

Add the page to `client/src/features/nutrition/palette.ts` with the keywords "Mahlzeiten", "Gerichte", "Rezepte" and "Recipes". "Mahlzeiten" and "Meals" currently belong to the module itself; move them.

## Work items

Each step can be tested and merged separately.

- [x] **14A Fitting:** `meal-fit.ts` with unit tests for the reference results, limits, `follows`, 0 flexible ingredients and determinism.
- [x] **14B Storage and REST:** migration, `meals.ts`, routes and PostgreSQL tests.
- [x] **14C MCP:** four tools, their tests and `docs/mcp-connector.md`.
- [x] **14D Web app:** Meals tab, meal view, editor, Save as meal, palette and browser test.
- [x] **14E Documentation:** a Meals section in `docs/food-discovery.md`, `docs/current-status.md`, the roadmap index and the in-app changelog.

Also update:

- `server/scripts/sync-dev.mjs`: add `nutrition.meals` and `nutrition.meal_items` after `nutrition.foods`.
- `server/src/domains/identity/account-export.ts`: include meals in the Nutrition and account export.
- `server/test/postgres/account-deletion.pg.test.mjs`: cover the new tables.

## Acceptance criteria

- [x] The reference results match exactly for amounts and within 0.1 for totals.
- [x] No fitted amount is outside its limits or off its step.
- [x] The same input always gives the same result.
- [x] A meal can be saved from logged food, fitted to the rest of the day and logged without a model.
- [x] Logging creates one entry per ingredient, and `get_nutrients` counts them like any other entry.
- [x] A repeated log request creates no duplicates. If one ingredient fails, nothing is saved.
- [x] Changing or deleting a meal does not change logged entries.
- [x] A food that changed its unit blocks fitting and logging with a message that names it.
- [x] Another account can neither read, fit, log nor reference foods of a meal.
- [x] MCP and the web app return the same amounts for the same target.
- [x] The web app works at 320, 390, 800 and 1280 px.

## Out of scope

- Cooking steps, photos, import from recipe websites
- Pantry, shopping list, prices
- Automatic meal plans for a whole day or week
- Fitting for vitamins and minerals
- Linking entries to the meal they came from; add a nullable column later if grouping is wanted
- Suggesting foods that are not part of the meal
- Logging only part of a cooked meal; the amounts can be edited before logging

## Verification and handoff

```sh
npm run check && npm run lint && npm run build
npm test
DACHO_TEST_POSTGRES_URL=… npm --prefix server run test:postgres
npm --prefix client run test:browser -- nutrition-smoke.mjs meals-browser.mjs
```

This repository is public. Use synthetic foods and targets in tests, fixtures and screenshots, never exported personal records. Do not deploy as part of this package. Record commands, results and open points in the checkpoint.

## Checkpoint

**2026-12-31, on top of `43dc348`:** 14A–14E are implemented. This checkpoint was written before the release; see [current status](../current-status.md) and the release workflow for deployment.

Verification, all local with synthetic data:

| Check | Result |
| --- | --- |
| `npm run check`, `npm run lint`, `npm run build` | passed |
| `npm test` | 219 server and 158 client tests passed |
| `test:postgres` on a disposable PostgreSQL 16 | 168 passed, 1 skipped |
| `test:browser`, all scripts | 37 passed, including `meals-browser.mjs` at 320, 390, 800 and 1280 px |

Decisions made during implementation:

- The foreign key from `meal_items` to `foods` is deferred. With the immediate check from the first draft, an account with meals could not be deleted.
- `nutrition.entries` had the same problem before this package: an account that had logged a personal food could not be deleted. Migration 0056 defers that check too.
- `log_meal` and the log route also accept `foodId` and `unit` per ingredient. If the meal changed since it was fitted, the request is refused with 409 instead of logging another food.
- An ingredient left out of a log request is skipped, like an amount of 0.
- If a total of the day is unknown because logged food has no nutrition values, fitting to the day returns 422 and asks for a target.
- The web app sends `POST …/fit`, but treats it as a read. It does not refresh other views.
- In the meal view, an ingredient that scales with another one follows a changed amount until its own amount is changed.

Open points:

- The release contains migrations 0055 and 0056. They add tables and defer one constraint, so the previous release keeps working with them.
- Not tested on a physical phone, or with a live MCP client or Notion inbox.
