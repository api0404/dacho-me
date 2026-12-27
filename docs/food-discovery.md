# Nutrition food discovery

The personal food catalog remains the source of loggable food IDs. The shared BLS reference catalog is independent of account data. Open Food Facts (OFF) is queried explicitly and cached separately in process. Nothing is copied into a personal catalog until the user chooses a result.

## Workflow

- Today → Quick add: search personal foods first (existing recency and usage ranking), then generic BLS foods. Search supports German and English names and selected Austrian aliases.
- Foods: search the personal catalog, or expand a reference result and add it.
- Select Search branded products or enter an EAN/UPC and choose Look up barcode for OFF. There is no remote search-as-you-type. Branded name searches use the Search-a-licious endpoint with German and English search languages; barcode lookups continue to use Product Opener v2. A single legacy search can recover an unavailable or empty search index, within the same request budget. Neither a provider rate limit nor a failed primary and secondary search is cached as an empty result. The public search index can lag the product database; barcode lookup is preferable when the exact code is known. Check the package and explicitly choose the 100 g/100 ml basis; missing macros cannot be logged.
- A reference is imported once per account/provider/code. Later imports return the existing personal profile, never overwrite a correction. If the confirmed profile changes during the import, automatic logging is skipped.
- Logged entries can be corrected: food, amount, day, time eaten and whether the amount is estimated. A food with a piece weight can be logged in pieces; the entry stores both the pieces and the measured amount. Confirming an estimate keeps its macro snapshot.
- History and past days use the target that applied on each day.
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

Expected for the documented BLS 4.0 package: 7,140 food records. The actual downloadable workbook has not yet been exercised in this implementation environment; run and verify the import before marking the feature live.

## Data sources and licenses

- Max Rubner-Institut (2025): Bundeslebensmittelschlüssel (BLS), Version 4.0 — Deutsche Nährstoffdatenbank. Karlsruhe. DOI: https://doi.org/10.25826/Data20251217-134202-0. CC BY 4.0: https://creativecommons.org/licenses/by/4.0/. Data normalized by dacho.me; all source nutrition values are per 100 g edible portion.
- Open Food Facts, https://world.openfoodfacts.org/terms-of-use (ODbL). Community data may be inaccurate or incomplete. Attribution and product URL are retained in the imported personal profile. OFF reference results are not merged into or redistributed as the BLS database. No product images are imported. The process cache is bounded and expires after 15 minutes; the upstream request limit is eight per minute per app process. Multi-process deployments must enforce a shared upstream rate limit.
- OFF uses normalized as-sold nutrient values, but the upstream suffix `_100g` can represent 100 ml for liquids. Explicit basis selection is mandatory. No density conversion is guessed.

## Implementation scope

This is the first vertical slice: reference storage/import, REST search/import, personal ranking, Quick add and catalog integration, branded search and manual barcode lookup. Camera decoding on iOS, USDA integration, full entry-level micronutrient snapshots and analytics, recipes and reusable meals are follow-up work. The original source micronutrients are retained with each imported reference but are not yet treated as measured intake.

Regression fixtures cover missing versus zero nutrients, independent account imports, concurrent retry, reference changes versus historical entries, and mocked OFF barcode, text-search, fallback and rate-limit calls. Live provider availability is not established by these fixtures. Run the repository's full validation and test the actual BLS download and iPhone flow before deployment.
