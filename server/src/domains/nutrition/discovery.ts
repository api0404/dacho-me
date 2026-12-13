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
  value.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase()
    .replace(/ß/g, "ss").replace(/[^\p{Letter}\p{Number}]+/gu, " ").trim();

const blsUrl = "https://doi.org/10.25826/Data20251217-134202-0";
const blsSelect = `b.code AS id, b.name, '' AS brand, 'g' AS unit,
  jsonb_build_object('kcal',b.kcal,'protein',b.protein,'carbs',b.carbs,'fat',b.fat) AS macros,
  b.release, 'bls' AS provider, '${blsUrl}' AS "sourceUrl"`;

export async function searchBls(user: string, query: string) {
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
    db.query<Reference>(`
      SELECT ${blsSelect}
      FROM nutrition.bls_foods b
      WHERE NOT EXISTS (
        SELECT 1 FROM nutrition.food_imports i
        WHERE i.user_id=$1 AND i.provider='bls' AND i.external_id=b.code
      )
      AND NOT EXISTS (
        SELECT 1 FROM unnest($2::text[]) term WHERE strpos(b.search_text,term)=0
      )
      ORDER BY (lower(b.name)=$3) DESC, starts_with(b.search_text,$3) DESC,
        (strpos(b.search_text,$3)>0) DESC, length(b.name),b.name,b.code
      LIMIT 24
    `, [user, normalized.split(" "), normalized]),
    db.query<{ available: boolean }>("SELECT EXISTS (SELECT 1 FROM nutrition.bls_foods) AS available"),
  ]);
  return { foods: results.rows, available: status.rows[0]?.available ?? false };
}

const finiteNutrient = (value: unknown, maximum: number) =>
  typeof value === "number" && Number.isFinite(value) && value >= 0 && value <= maximum
    ? value : null;

function asObject(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value)
    ? value as Record<string, unknown> : {};
}
function text(value: unknown, length: number) {
  return typeof value === "string" ? value.trim().slice(0,length) : "";
}

export function normalizeOffProduct(raw: unknown): Snapshot | null {
  const product = asObject(raw), nutrients = asObject(product.nutriments);
  const id = text(product.code, 14);
  const name = text(product.product_name_de,150) || text(product.product_name,150) ||
    text(product.product_name_en,150);
  if (!/^\d{8,14}$/.test(id) || !name || product.no_nutrition_data === "on") return null;
  return {
    provider: "off", id, name, brand: text(product.brands,100),
    // OFF's _100g fields can mean 100 ml for liquids. Never infer the basis.
    unit: null,
    macros: {
      kcal: finiteNutrient(nutrients["energy-kcal_100g"],1000),
      protein: finiteNutrient(nutrients.proteins_100g,100),
      carbs: finiteNutrient(nutrients.carbohydrates_100g,100),
      fat: finiteNutrient(nutrients.fat_100g,100),
    },
    sourceUrl: "https://world.openfoodfacts.org/product/" + id,
    release: text(String(product.last_modified_t ?? ""),40),
    nutrients: Object.fromEntries(Object.entries(nutrients).filter(([key,value]) =>
      key.endsWith("_100g") && typeof value === "number" && Number.isFinite(value))),
  };
}

// Public, bounded process cache. Personal profiles and query history are never
// sent to OFF automatically. All remote lookups require explicit user action.
const ttl = 15 * 60_000;
const searches = new Map<string,{ at: number; foods: Snapshot[] }>();
const products = new Map<string,{ at: number; food: Snapshot }>();
const requests: number[] = [];
function put<K,V>(cache: Map<K,V>, key: K, value: V, maximum: number) {
  cache.delete(key);
  cache.set(key,value);
  if (cache.size > maximum) cache.delete(cache.keys().next().value!);
}
const fields = "code,product_name,product_name_de,product_name_en,brands,nutriments,last_modified_t,no_nutrition_data";
export async function searchOff(user: string, query: string) {
  const key = query.trim().toLowerCase();
  if (key.length < 2 || key.length > 120) throw new HttpError(400,"Enter a food name or barcode.");
  let cached = searches.get(key);
  const now = Date.now();
  if (!cached || now - cached.at >= ttl) {
    while (requests.length && requests[0] <= now - 60_000) requests.shift();
    if (requests.length >= 8) throw new HttpError(429,"Brand search is temporarily limited. Try again in a minute.");
    requests.push(now);
    const barcode = /^\d{8,14}$/.test(key);
    const url = barcode
      ? new URL("https://world.openfoodfacts.org/api/v2/product/" + key + ".json")
      : new URL("https://world.openfoodfacts.org/cgi/search.pl");
    url.searchParams.set("fields",fields);
    if (!barcode) {
      url.searchParams.set("search_terms",key);
      url.searchParams.set("search_simple","1");
      url.searchParams.set("action","process");
      url.searchParams.set("json","1");
      url.searchParams.set("page_size","24");
    }
    let payload: Record<string,unknown>;
    try {
      const response = await fetch(url,{
        headers: { "User-Agent": "dacho.me/1.0 (https://dacho.me)", Accept: "application/json" },
        signal: AbortSignal.timeout(8000),
      });
      if (!response.ok && !(barcode && response.status === 404)) throw new Error("Provider unavailable");
      payload = asObject(await response.json());
    } catch {
      throw new HttpError(503,"Open Food Facts is unavailable. Personal foods and BLS are unaffected.");
    }
    const items = barcode ? [payload.product] : Array.isArray(payload.products) ? payload.products : [];
    const foods = [...new Map(items.slice(0,24).flatMap(item => {
      const food = normalizeOffProduct(item);
      return food ? [[food.id,food] as const] : [];
    })).values()];
    cached = {at: now,foods};
    put(searches,key,cached,128);
    for (const food of foods) put(products,food.id,{at:now,food},512);
  }
  // Refresh selection cache even when a query cache hit is used.
  for (const food of cached.foods) put(products,food.id,{at:cached.at,food},512);
  const { rows } = await postgresConnection().query<{ external_id: string }>(
    "SELECT external_id FROM nutrition.food_imports WHERE user_id=$1 AND provider='off' AND external_id=ANY($2::text[])",
    [user,cached.foods.map(food=>food.id)],
  );
  const imported = new Set(rows.map(row=>row.external_id));
  return {foods:cached.foods.filter(food=>!imported.has(food.id)).map(({nutrients: _nutrients,...food})=>food)};
}

export async function importReference(user: string, input: Record<string,unknown>) {
  const provider = input.provider, id = input.id;
  if ((provider !== "bls" && provider !== "off") || typeof id !== "string" || id.length > 40 || !id)
    throw new HttpError(400,"Choose a reference food.");
  return changeNutrition(user,async db => {
    const existing = (await db.query<{ food_id: string }>(
      "SELECT food_id FROM nutrition.food_imports WHERE user_id=$1 AND provider=$2 AND external_id=$3",
      [user,provider,id],
    )).rows[0];
    if (existing) return findFood(user,existing.food_id);
    let reference: Snapshot | undefined;
    if (provider === "bls") {
      reference = (await db.query<Snapshot>(`SELECT ${blsSelect}, b.nutrients
        FROM nutrition.bls_foods b WHERE b.code=$1`,[id])).rows[0];
    } else {
      const cached = products.get(id);
      if (cached && Date.now()-cached.at < ttl) reference = cached.food;
    }
    if (!reference) throw new HttpError(404,"Reference expired or unavailable. Search again.");
    const unit = provider === "bls" ? "g" : input.unit;
    if (unit !== "g" && unit !== "ml") throw new HttpError(400,"Confirm whether the package lists values per 100 g or 100 ml.");
    if (Object.values(reference.macros).some(value=>value === null))
      throw new HttpError(422,"Missing nutrition values. Create a custom food using verified values instead.");
    const notes = provider === "bls"
      ? "Max Rubner-Institut (2025), BLS 4.0, CC BY 4.0; code " + id + "; " + blsUrl
      : "Open Food Facts (ODbL), community-provided values; check package label. " + reference.sourceUrl;
    const food = await saveFood(user,{
      name:reference.name.slice(0,150), brand:reference.brand, category:"",
      unit, macros:reference.macros, source:"Standardwert", notes,
    });
    await db.query(
      "INSERT INTO nutrition.food_imports (user_id,provider,external_id,food_id,reference_snapshot) VALUES ($1,$2,$3,$4,$5::jsonb)",
      [user,provider,id,food.id,JSON.stringify({...reference,unit})],
    );
    return food;
  });
}
