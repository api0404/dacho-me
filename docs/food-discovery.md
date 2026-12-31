# Nutrition food discovery

The personal food catalog remains the source of loggable food IDs. The shared BLS reference catalog is independent of account data. Open Food Facts (OFF) is queried explicitly and cached separately in process. Nothing is copied into a personal catalog until the user chooses a result.

## Workflow

- Today → Quick add: search personal foods first (existing recency and usage ranking), then generic BLS foods. Search supports German and English names and selected Austrian aliases.
- Foods: search the personal catalog, or expand a reference result and add it.
- Select Search branded products or enter an EAN/UPC and choose Look up barcode for OFF. There is no remote search-as-you-type. Branded name searches use the Search-a-licious endpoint with German and English search languages; barcode lookups continue to use Product Opener v2. A single legacy search can recover an unavailable or empty search index, within the same request budget. Neither a provider rate limit nor a failed primary and secondary search is cached as an empty result. The public search index can lag the product database; barcode lookup is preferable when the exact code is known. Check the package and explicitly choose the 100 g/100 ml basis; missing macros cannot be logged.
- A reference is imported once per account/provider/code. Later imports return the existing personal profile, never overwrite a correction. If the confirmed profile changes during the import, automatic logging is skipped.
- Logged entries can be corrected: food, amount, day, time eaten and whether the amount is estimated. A food with a piece weight can be logged in pieces; the entry stores both the pieces and the measured amount. Confirming an estimate keeps its macro snapshot.
- History and past days use the target that applied on each day.
- Each food in Quick add shows its usual amount (`firstAmount`: logged most often, then the profile). The plus logs that amount; a food without one opens instead, because no amount is made up. The name opens `FoodAmount`, the scale and field shared with Quick add on Home, plus an optional time and an estimate mark. Both start empty for every food. The REST API stamps an entry for today without a time with the current time (`eatenNow`); an earlier day stays without one, and a retry keeps the first stamp. Assistants pass `consumedAt` themselves, and an omitted time stays unknown. Pieces are always booked as an estimate.
- Quick add uses the existing booking IDs and historical macro snapshots. An imported food remains available if logging fails or the user navigates away.

## Install BLS 4.0

Apply migrations first. Importing is an explicit operator task and is not part of application startup, CI or automatic deploy. The reference database can be empty without affecting existing nutrition features.

From a source checkout, with Node dependencies installed:

```sh
python3 -m venv ~/.local/share/dacho-bls-venv
~/.local/share/dacho-bls-venv/bin/python -m pip install 'openpyxl==3.1.5'
# Set DATABASE_URL securely to the intended PostgreSQL target before running.
BLS_PYTHON="$HOME/.local/share/dacho-bls-venv/bin/python" npm --prefix server run import:bls
```

The importer obtains a current download link from https://blsdb.de/download rather than storing a short-lived URL token. If automated downloading is unavailable, download the official ZIP (or its `BLS_4_0_Daten_2025_DE.xlsx` workbook) in a browser and run:

```sh
BLS_PYTHON="$HOME/.local/share/dacho-bls-venv/bin/python" npm --prefix server run import:bls -- /path/to/BLS_4_0_2025_DE.zip
```

In a packaged release, use `node server/dist/scripts/import-bls.mjs [file]` with the same environment variables and a suitable working directory. Do not copy the full dataset into Git. The database role needs SELECT/INSERT/DELETE on nutrition.bls_foods. The script validates expected nutrient component codes, units, food count and uniqueness. It replaces only the public reference rows, transactionally; a failed preparation rolls back and preserves the previous dataset. It preserves all 138 nutrient components and source/reference annotations in JSON, including null values. Existing food imports and entries are never rewritten.

Check after import:

```sql
SELECT release,count(*) FROM nutrition.bls_foods GROUP BY release;
```

Expected for the documented BLS 4.0 package: 7,140 food records. On 2026-12-30 the official workbook was imported into a disposable database: 7,140 foods, with 5,677 trace markers and 110,083 `-` cells kept in `raw`. Run the check above on the live database as well.

The workbook has no number for some amounts. `-` means that BLS has no information. `TR`, `<LOD`, `<LOQ` and `<LOD or <LOQ` mark traces that are too small to quantify. Both kinds have `value: null`; the original text is kept in `raw`. The nutrient analysis reads traces from `raw` as a known amount of about zero and counts them separately. An import made before this analysis existed already contains `raw`, so it does not have to be repeated. The importer also accepts a numeric limit such as `< 0,1` and stops at any other text, so that a new marker cannot silently become a missing value.

## Food components and nutrients

Each personal food is mapped once to BLS codes. After that, SQL and TypeScript calculate everything; no model is involved. The results are available in Nutrition → Nutrients (see below) and over [MCP](mcp-connector.md).

- `nutrition.food_mappings` holds one header per food: unit (g or ml), status (`estimated` or `verified`) and revision. A verified header without components states that the food adds no nutrients, for example creatine.
- `nutrition.food_components` holds BLS codes with grams per 100 g or 100 ml of the food. Dishes have several rows, and a code can belong to many foods. The grams include density, so 100 ml of milk are about 103 g, and they do not have to add up to 100.
- There is no foreign key to `nutrition.bls_foods`, because the importer empties that table. Codes are checked when a mapping is saved. If a later release drops a code, the mapping stays, its values become unknown and `get_nutrients` lists the code under `warnings`.
- `nutrition.food_nutrient_sets` and `nutrition.food_nutrients` hold own values of a food: nutrient code, value per 100 g or 100 ml of the food, source and status. They do not need a mapping. The header carries unit and revision and exists only while there is at least one value.

The calculation in `nutrients.ts` follows these rules:

- The amount is entry quantity × component grams × BLS value, read live. Nothing is stored with the entry, so correcting a mapping also changes past days. Food macros and entries are never written.
- An entry counts only if its unit equals the unit of the mapping. After a food changes between g and ml, new entries are listed as `unit_mismatch` until the mapping is saved again in the new unit. Entries in the old unit then drop out.
- For each nutrient an own value comes first, then the components, otherwise the amount is unknown. An own value is entry quantity × value per 100 g/ml of the food and is never scaled with the grams of the components. An own null states that the amount is unknown and hides the components; an own 0 is a real zero.
- Own values have their own unit check. An entry whose unit fits only one of the two uses that one.
- A food with own values but without components counts for those nutrients. All others are `unknownEntries` and lower the coverage. The food stays in `unmapped` with the reason `own_values_only` and is not part of `mapped`.
- Unknown is null, never 0. If one component of a dish is unknown, the known part is added to the total, but the entry does not count as covered.
- `coveragePercent` is the share of logged calories from fully known entries. Entries without a food or mapping are not covered. Salt, water and supplements have no calories and barely show up in this number; check `unmapped`, `partialEntries` and `unknownEntries` as well.
- The average uses days marked complete on which at least one amount is known.
- `estimatedPercent` is the share of the amount that comes from values with the status `estimated`: the status of the own value where one is used, otherwise that of the mapping.
- Food macros are compared with those of the components. Differences above 20 % and above 20 kcal or 3 g per 100 g/ml produce a warning and do not block saving.

The food editor shows the mapping read-only. `GET /nutrition/foods/:id/components` returns `{ mapping, macroWarnings, overrides }` from the same functions as MCP and is requested only when the editor opens. A food without a mapping returns 200 with `mapping: null`; an unknown food or one of another account returns 404. A component whose code is missing from the current release has `name: null`. The editor compares the mapping's unit with the saved unit of the food, shows no total of the grams, and stays usable if the request fails. Mappings are changed only over MCP.

Own values are set over MCP with `set_food_nutrients`, which replaces all own values of a food. The unit of a value is fixed by its code: it is the unit in the imported BLS data and is not stored, so check own values if a future release changes a unit. Calories and macros are rejected because they belong to the food profile. The editor shows each own value next to the BLS value of the components, with source and status. "Reset to BLS" calls `DELETE /nutrition/foods/:id/nutrients/:code?revision=…`. The JSON export of Nutrition contains the own values.

### Nutrients view

`GET /nutrition/nutrients?days=7|30|90` returns everything the view shows. `nutrient-view.ts` reuses `computeNutrients`; the client only formats and draws. All verdicts come from `assessNutrients` in `nutrient-assessment.ts`, which `get_nutrients` uses as well, so page and assistant always agree.

- Only complete days before the account's current day count. Today is left out because a running day is complete by default. The amount is the total divided by all complete days.
- EPA and DHA are one sum. Its coverage is the lower one of the two.
- The status is decided in this order: sodium above its guideline, at least 80% of an upper limit, target reached, amount divided by coverage below 80% of the target (low), otherwise just below. Without a known amount or any coverage there is no status.
- Below 95% coverage the view shows `≥`. Selenium, fluoride, chloride and nutrients without a target in the chosen source are never rated.
- Sentences come from templates in `nutrient-text.ts`. "No fish logged" appears only if no logged food in the period has a fish component. `isFish` covers BLS group T, the dishes in Y6 (without snails) and a reviewed list of dishes in other groups. Check that list when a new BLS release is imported. A food without a mapping cannot be recognized as fish.
- "What would change it?" calculates its portions from the imported BLS rows and stores nothing.
- An account without BLS data, complete days or mapped foods gets an explanation instead of numbers.

### Reference values

`nutrient-references.ts` holds the targets, upper limits and guidelines of DGE/ÖGE, EFSA and NASEM by sex and age from 15, with the page of every value and the date it was checked. The version is that date. When you change a value, read the official page again and update both.

- DGE and ÖGE publish no upper limits, so their profile uses those of EFSA. EFSA groups change at 18, also inside the DGE group from 15 to 18.
- Limits that only cover supplements, added forms or retinol are left out: magnesium, folic acid, niacin, preformed vitamin A and the NASEM limit for vitamin E.
- For iron and manganese EFSA gives a safe level of intake instead of an upper limit. It is used as the limit and labelled in the detail.
- DGE gives no fiber value below 19, and no value for EPA and DHA. The latter uses the EFSA value and says so.
- The NASEM values were read from the tables of Health Canada, because the NASEM pages refuse automated requests.
- Iron for women changes with menopause. The view assumes 51. Pregnancy and breastfeeding are not covered.

`nutrition.reference_profiles` stores only the chosen source. Date of birth and sex are account details in `identity.personal_details` (`/account/personal-details`, Settings → Account). The age group is calculated from the date of birth and the account's day and never stored. Development sync copies neither table.

BLS values describe average foods. Fortified products and supplements have no matching BLS code. Set the values of their label as own values, converted to 100 g or 100 ml.

## Meals

A meal is a saved combination of personal foods, stored in `nutrition.meals` and `nutrition.meal_items`. It is a template, not a food: it holds amounts, rules and an effort (`quick`, `normal`, `elaborate`) but no nutrition values. Foods are read live, so a corrected profile changes the next suggestion. Whether a meal is high in protein, carbs or fat is derived from its energy (at least 30%, 55% or 45%) and never stored.

| Rule | Meaning |
| --- | --- |
| Always this amount (`fixed`) | The saved amount |
| Between … and … (`flexible`) | Free between minimum and maximum in steps, for at most 6 of 20 ingredients |
| Scales with … (`follows`) | Keeps its ratio to a flexible ingredient of the same meal |

### What should I eat?

A suggestion is one saved meal, or two if one is not enough, plus up to three foods marked as snack (`foods.snack`). `server/src/domains/nutrition/meal-plan.ts` calculates it without a model, for the web app and MCP alike.

- **Amounts.** A flexible ingredient moves at most 20% from its saved amount within its limits, but always at least one step if the limits allow it.
- **Snack portions.** A snack stays between `foods.snack_minimum` and `foods.snack_maximum`, set in the food editor or with `save_nutrition_food`. Logged amounts do not matter, because a food can also be eaten as a meal. A food marked as snack without a portion gets the default: up to about 250 kcal, at most 200 g or 500 ml, from about 40% of that, and in whole pieces if it has a piece size (at least one). Snacks from before migration 0058 have no stored portion and use the default until they are saved again. A changed unit resets the portion.
- **Snacks per plan.** At most three, and at most one drink (unit `ml`). The fewest snacks that make a meal good enough are used. A snack that is already in the meal is not added.
- **Two meals.** If a meal with snacks stays more than 100 kcal below the target, it is also tried together with another saved meal. Two meals whose food with the most calories is the same are not combined; this compares catalog foods, so two different rice products count as different. A plan names its meals in `meals`, and each item has the `mealId` it is logged under. What two meals share, such as snacks, has none. Plans without a repeated meal are preferred.
- **Locked foods.** `lockedFoods` of `suggest_meals` sets exact amounts in g, ml or pieces. An ingredient gets its amount in the meal, even outside its limits, and any other food is added to every plan. The rest is fitted around them, also with `mealsLeft` above 1. Locked snacks count towards the limits above.
- **Search.** Every meal is first compared at five sizes with all sets of up to three of the 20 most used snacks, in three amounts each. `fitMeal` in `meal-fit.ts` then calculates the exact amounts of the eight best meals. For pairs, the 40 most promising are compared and the best eight calculated. The result is deterministic and close to the best one, but not guaranteed to be it.
- **Good enough.** Within 100 kcal, at most 20 g protein below and 15 g fat above the target. Good plans are ranked by how often the meal was logged in 90 days, how long ago that was (a meal from yesterday ranks lower), effort and few snacks. If fewer than three are good, the closest ones follow and `misses` says what does not fit.
- **Target.** What is left of the day. `plannedKcal` is taken off calories and carbs only. With `mealsLeft` above 1, meals keep their saved amounts, get no snacks and are compared with an even share. A calorie `target` replaces all of this; its macros follow in the proportion of the daily targets. If no calories are left there are no plans, and `note` says so in the web app and over MCP.
- **Left out.** Meals that contain an excluded food, exceed the chosen effort or cannot be calculated. The unit of each ingredient is saved with the meal. If its food changes between g and ml, the meal is skipped and names the ingredient until its amount is saved again, because no density is guessed.

The web app keeps the options and the foods that are not available for one day in the browser.

### Changing and logging a plan

A plan is a free list of foods, amounts and locks and never changes the saved meal. `POST /nutrition/plans/adjust` fits everything that is not locked. `POST /nutrition/plans/log` and `log_meal` save exactly the given amounts as one normal entry per food, together or not at all. The request carries its own `requestId`, and a retry returns the first result. An amount in pieces is stored like any other counted portion and marked as estimated.

`entries.meal_id` links the entries to the meal they were logged with. Two meals of one plan each get their own entries. The link groups them in Today and counts how often a meal is eaten, and no calculation uses it. Deleting the meal clears it.

## Data sources and licenses

- Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0 — Deutsche Nährstoffdatenbank. Karlsruhe. DOI: https://doi.org/10.25826/Data20251217-134202-0. CC BY 4.0: https://creativecommons.org/licenses/by/4.0/. Data normalized by dacho.me; all source nutrition values are per 100 g edible portion.
- Open Food Facts, https://world.openfoodfacts.org/terms-of-use (ODbL). Community data may be inaccurate or incomplete. Attribution and product URL are retained in the imported personal profile. OFF reference results are not merged into or redistributed as the BLS database. No product images are imported. The process cache is bounded and expires after 15 minutes; the upstream request limit is eight per minute per app process. Multi-process deployments must enforce a shared upstream rate limit.
- OFF uses normalized as-sold nutrient values, but the upstream suffix `_100g` can represent 100 ml for liquids. Explicit basis selection is mandatory. No density conversion is guessed.

## Implementation scope

This is the first vertical slice: reference storage/import, REST search/import, personal ranking, Quick add and catalog integration, branded search and manual barcode lookup. Camera decoding on iOS, USDA integration and recipes with cooking steps are follow-up work. Reusable meals are described under [Meals](#meals). Importing a BLS food does not map it automatically. The micronutrients in `food_imports.reference_snapshot` are kept for reference; `get_nutrients` reads the current BLS table.

Regression fixtures cover missing versus zero nutrients, independent account imports, concurrent retry, reference changes versus historical entries, and mocked OFF barcode, text-search, fallback and rate-limit calls. Live provider availability is not established by these fixtures. Run the repository's full validation and test the actual BLS download and iPhone flow before deployment.
