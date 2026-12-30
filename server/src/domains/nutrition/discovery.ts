import { publicOrigin } from "../../shared/origins.js";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import { changeNutrition, findFood, saveFood, type Macros } from "./data.js";

type Provider = "bls" | "off";
type Reference = {
  provider: Provider;
  id: string;
  name: string;
  brand: string;
  unit: "g" | null;
  macros: Macros;
  sourceUrl: string;
  release: string;
};
type Snapshot = Reference & { nutrients: unknown };

export const normalizeFoodSearch = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ")
    .trim();

const blsUrl = "https://doi.org/10.25826/Data20251217-134202-0";
const blsSelect = `b.code AS id, b.name, '' AS brand, 'g' AS unit,
  jsonb_build_object('kcal',b.kcal,'protein',b.protein,'carbs',b.carbs,'fat',b.fat) AS macros,
  b.release, 'bls' AS provider, '${blsUrl}' AS "sourceUrl"`;

export async function searchBls(user: string, query: string) {
  const { foods, available } = await searchReferenceFoods(
    user,
    query,
    24,
    false,
  );
  return {
    foods: foods.map(({ englishName: _name, foodId: _id, ...food }) => food),
    available,
  };
}

/** Reference foods with the personal food they were imported as, if any. */
export async function searchReferenceFoods(
  user: string,
  query: string,
  limit: number,
  includeImported = true,
) {
  const normalized = normalizeFoodSearch(query)
    .replace(/\brinderfaschiertes\b/g, "rind hackfleisch")
    .replace(/\bfaschiertes\b/g, "hackfleisch")
    .replace(/\btopfen\b/g, "quark")
    .replace(/\bparadeiser\b/g, "tomate")
    .replace(/\berdapfel\b/g, "kartoffel")
    .replace(/\bmarille[n]?\b/g, "aprikose")
    .replace(/\bobers\b/g, "sahne");
  if (normalized.length < 2) return { foods: [], available: true };
  const db = postgresConnection();
  const [results, status] = await Promise.all([
    db.query<Reference & { englishName: string; foodId: string | null }>(
      `
      SELECT ${blsSelect}, b.english_name AS "englishName", i.food_id AS "foodId"
      FROM nutrition.bls_foods b
      LEFT JOIN nutrition.food_imports i
        ON i.user_id=$1 AND i.provider='bls' AND i.external_id=b.code
      WHERE ($4 OR i.food_id IS NULL)
      AND NOT EXISTS (
        SELECT 1 FROM unnest($2::text[]) term WHERE strpos(b.search_text,term)=0
      )
      ORDER BY (lower(b.name)=$3) DESC, starts_with(b.search_text,$3) DESC,
        (strpos(b.search_text,$3)>0) DESC, length(b.name),b.name,b.code
      LIMIT $5
    `,
      [user, normalized.split(" "), normalized, includeImported, limit],
    ),
    db.query<{ available: boolean }>(
      "SELECT EXISTS (SELECT 1 FROM nutrition.bls_foods) AS available",
    ),
  ]);
  return { foods: results.rows, available: status.rows[0]?.available ?? false };
}

const finiteNutrient = (value: unknown, maximum: number) =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= 0 &&
  value <= maximum
    ? value
    : null;

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : {};
}
function text(value: unknown, length: number) {
  return typeof value === "string" ? value.trim().slice(0, length) : "";
}

function localizedName(value: unknown): string {
  if (typeof value === "string") return text(value, 150);
  const object = asObject(value);
  return (
    text(object.de, 150) ||
    text(object.en, 150) ||
    text(object.main, 150) ||
    Object.values(object)
      .map((item) => text(item, 150))
      .find(Boolean) ||
    ""
  );
}
function brandName(value: unknown): string {
  return Array.isArray(value)
    ? text(value.filter((item) => typeof item === "string").join(", "), 100)
    : text(value, 100);
}
export function normalizeOffProduct(raw: unknown): Snapshot | null {
  const product = asObject(raw),
    nutrients = asObject(product.nutriments);
  const id = text(product.code, 14);
  const name =
    text(product.product_name_de, 150) ||
    localizedName(product.product_name) ||
    text(product.product_name_en, 150);
  if (
    !/^\d{8,14}$/.test(id) ||
    !name ||
    product.no_nutrition_data === "on" ||
    product.no_nutrition_data === true
  )
    return null;
  return {
    provider: "off",
    id,
    name,
    brand: brandName(product.brands),
    // OFF's _100g fields can mean 100 ml for liquids. Never infer the basis.
    unit: null,
    macros: {
      kcal: finiteNutrient(nutrients["energy-kcal_100g"], 1000),
      protein: finiteNutrient(nutrients.proteins_100g, 100),
      carbs: finiteNutrient(nutrients.carbohydrates_100g, 100),
      fat: finiteNutrient(nutrients.fat_100g, 100),
    },
    sourceUrl: "https://world.openfoodfacts.org/product/" + id,
    release: text(String(product.last_modified_t ?? ""), 40),
    nutrients: Object.fromEntries(
      Object.entries(nutrients).filter(
        ([key, value]) =>
          key.endsWith("_100g") &&
          typeof value === "number" &&
          Number.isFinite(value),
      ),
    ),
  };
}

// Public, bounded process cache. Personal profiles and query history are never
// sent to OFF automatically. All remote lookups require explicit user action.
const ttl = 15 * 60_000;
const searches = new Map<string, { at: number; foods: Snapshot[] }>();
const products = new Map<string, { at: number; food: Snapshot }>();
const requests: number[] = [];
function put<K, V>(cache: Map<K, V>, key: K, value: V, maximum: number) {
  cache.delete(key);
  cache.set(key, value);
  if (cache.size > maximum) cache.delete(cache.keys().next().value!);
}
const fields =
  "code,product_name,product_name_de,product_name_en,brands,nutriments,last_modified_t,no_nutrition_data";
const searchFields =
  "code,product_name,brands,nutriments,last_modified_t,no_nutrition_data";
const headers = {
  "User-Agent": `dacho.me/1.0 (${publicOrigin})`,
  Accept: "application/json",
};
class OffFailure extends Error {
  constructor(
    readonly service: string,
    readonly reason: string,
    readonly status?: number,
  ) {
    super(service + ": " + reason);
  }
}
function reserveRequest() {
  const now = Date.now();
  while (requests.length && requests[0] <= now - 60_000) requests.shift();
  if (requests.length >= 8)
    throw new HttpError(
      429,
      "Brand search is temporarily limited. Try again in a minute.",
    );
  requests.push(now);
}
async function offRequest(url: URL, service: string, barcode = false) {
  reserveRequest();
  let response: Response;
  try {
    response = await fetch(url, { headers, signal: AbortSignal.timeout(8000) });
  } catch (error) {
    throw new OffFailure(
      service,
      error instanceof Error &&
        (error.name === "TimeoutError" || error.name === "AbortError")
        ? "timeout"
        : "network",
    );
  }
  if (barcode && response.status === 404) return null;
  if (!response.ok) throw new OffFailure(service, "http", response.status);
  try {
    const payload = await response.json();
    if (!payload || typeof payload !== "object" || Array.isArray(payload))
      throw new Error("Invalid response");
    return asObject(payload);
  } catch {
    throw new OffFailure(service, "invalid JSON");
  }
}
function searchUrl(query: string) {
  const url = new URL("https://search.openfoodfacts.org/search");
  // Treat user input as a plain search, not arbitrary Lucene syntax.
  const escaped = query.replace(
    /[+\-!(){}\[\]^"~*?:\\/|&]/g,
    (character) => "\\" + character,
  );
  url.searchParams.set("q", escaped);
  url.searchParams.set("langs", "de,en");
  url.searchParams.set("fields", searchFields);
  url.searchParams.set("page_size", "24");
  return url;
}
function legacyUrl(query: string) {
  const url = new URL("https://world.openfoodfacts.org/cgi/search.pl");
  for (const [name, value] of Object.entries({
    fields,
    search_terms: query,
    search_simple: "1",
    action: "process",
    json: "1",
    page_size: "24",
  }))
    url.searchParams.set(name, value);
  return url;
}
async function lookupOff(query: string): Promise<unknown[]> {
  if (/^\d{8,14}$/.test(query)) {
    const url = new URL(
      "https://world.openfoodfacts.org/api/v2/product/" + query + ".json",
    );
    url.searchParams.set("fields", fields);
    const payload = await offRequest(url, "barcode", true);
    if (!payload || payload.status === 0) return [];
    if (!payload.product || typeof payload.product !== "object")
      throw new OffFailure("barcode", "unexpected response");
    return [payload.product];
  }
  let originalFailure: OffFailure | undefined;
  try {
    const payload = await offRequest(searchUrl(query), "search-a-licious");
    if (!Array.isArray(payload?.hits))
      throw new OffFailure("search-a-licious", "unexpected response");
    if (payload.hits.length) return payload.hits;
    // The search index may lag the product database. Try the legacy search once.
  } catch (error) {
    if (!(error instanceof OffFailure) || error.status === 429) throw error;
    originalFailure = error;
  }
  try {
    const payload = await offRequest(legacyUrl(query), "legacy search");
    if (!Array.isArray(payload?.products))
      throw new OffFailure("legacy search", "unexpected response");
    return payload.products;
  } catch (error) {
    if (!(error instanceof OffFailure) || error.status === 429) throw error;
    if (originalFailure) {
      // Preserve both upstream diagnostics without logging food queries or response bodies.
      console.warn(
        "Open Food Facts lookup failed:",
        originalFailure.message,
        originalFailure.status ?? "",
        error.message,
        error.status ?? "",
      );
      throw error;
    }
    // A successful, empty search is valid even if the secondary index is unavailable.
    return [];
  }
}
export async function searchOff(user: string, query: string) {
  const key = query.trim().toLowerCase();
  if (key.length < 2 || key.length > 120)
    throw new HttpError(400, "Enter a food name or barcode.");
  let cached = searches.get(key);
  const now = Date.now();
  if (!cached || now - cached.at >= ttl) {
    let items: unknown[];
    try {
      items = await lookupOff(key);
    } catch (error) {
      if (!(error instanceof OffFailure)) throw error;
      console.warn(
        "Open Food Facts lookup failed:",
        error.message,
        error.status ?? "",
      );
      if (error.status === 429)
        throw new HttpError(
          429,
          "Open Food Facts is rate limiting requests. Try again in a minute.",
        );
      if (error.reason === "timeout")
        throw new HttpError(
          504,
          "Open Food Facts did not respond in time. Personal foods and BLS are unaffected.",
        );
      throw new HttpError(
        503,
        "Open Food Facts is unavailable. Personal foods and BLS are unaffected.",
      );
    }
    const foods = [
      ...new Map(
        items.slice(0, 24).flatMap((item) => {
          const food = normalizeOffProduct(item);
          return food ? [[food.id, food] as const] : [];
        }),
      ).values(),
    ];
    cached = { at: now, foods };
    put(searches, key, cached, 128);
    for (const food of foods) put(products, food.id, { at: now, food }, 512);
  }
  // Refresh selection cache even when a query cache hit is used.
  for (const food of cached.foods)
    put(products, food.id, { at: cached.at, food }, 512);
  const { rows } = await postgresConnection().query<{ external_id: string }>(
    "SELECT external_id FROM nutrition.food_imports WHERE user_id=$1 AND provider='off' AND external_id=ANY($2::text[])",
    [user, cached.foods.map((food) => food.id)],
  );
  const imported = new Set(rows.map((row) => row.external_id));
  return {
    foods: cached.foods
      .filter((food) => !imported.has(food.id))
      .map(({ nutrients: _nutrients, ...food }) => food),
  };
}

export async function importReference(
  user: string,
  input: Record<string, unknown>,
) {
  const provider = input.provider,
    id = input.id;
  if (
    (provider !== "bls" && provider !== "off") ||
    typeof id !== "string" ||
    id.length > 40 ||
    !id
  )
    throw new HttpError(400, "Choose a reference food.");
  return changeNutrition(user, async (db) => {
    const existing = (
      await db.query<{ food_id: string }>(
        "SELECT food_id FROM nutrition.food_imports WHERE user_id=$1 AND provider=$2 AND external_id=$3",
        [user, provider, id],
      )
    ).rows[0];
    if (existing) return findFood(user, existing.food_id);
    let reference: Snapshot | undefined;
    if (provider === "bls") {
      reference = (
        await db.query<Snapshot>(
          `SELECT ${blsSelect}, b.nutrients
        FROM nutrition.bls_foods b WHERE b.code=$1`,
          [id],
        )
      ).rows[0];
    } else {
      const cached = products.get(id);
      if (cached && Date.now() - cached.at < ttl) reference = cached.food;
    }
    if (!reference)
      throw new HttpError(
        404,
        "Reference expired or unavailable. Search again.",
      );
    const unit = provider === "bls" ? "g" : input.unit;
    if (unit !== "g" && unit !== "ml")
      throw new HttpError(
        400,
        "Confirm whether the package lists values per 100 g or 100 ml.",
      );
    if (Object.values(reference.macros).some((value) => value === null))
      throw new HttpError(
        422,
        "Missing nutrition values. Create a custom food using verified values instead.",
      );
    const notes =
      provider === "bls"
        ? "Max Rubner-Institut (2025), BLS 4.0, CC BY 4.0; code " +
          id +
          "; " +
          blsUrl
        : "Open Food Facts (ODbL), community-provided values; check package label. " +
          reference.sourceUrl;
    const food = await saveFood(user, {
      name: reference.name.slice(0, 150),
      brand: reference.brand,
      category: "",
      unit,
      macros: reference.macros,
      source: "Standardwert",
      notes,
    });
    await db.query(
      "INSERT INTO nutrition.food_imports (user_id,provider,external_id,food_id,reference_snapshot) VALUES ($1,$2,$3,$4,$5::jsonb)",
      [user, provider, id, food.id, JSON.stringify({ ...reference, unit })],
    );
    return food;
  });
}
