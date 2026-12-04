import { HttpError } from "../../shared/errors.js";
import type { Notion } from "../integrations/notion/client.js";
import { dayOf, entryItem, foodItem, macroKeys, range, readGoals, shift, summarize, targetHistory, today, validDay } from "./data.js";
import type { Sources } from "./settings.js";

function groupBy<T>(items: T[], keyFor: (item: T) => string) {
  const groups = new Map<string, T[]>();
  for (const item of items) {
    const key = keyFor(item);
    const group = groups.get(key);
    if (group) group.push(item);
    else groups.set(key, [item]);
  }
  return groups;
}

export function foodUsage(pages: Awaited<ReturnType<typeof range>>, includeEstimates = false) {
  const usage = new Map<string, {
    count: number; latest: string; exactAt: string; quantity: number | null; unit: string;
  }>();
  for (const page of pages) {
    const entry = entryItem(page);
    const exact = entry.quantityStatus === "Genau" && entry.source !== "Schätzung";
    if (!entry.foodId || (!exact && !includeEstimates)) continue;
    const eventTime = Date.parse(entry.consumedAt ?? entry.createdAt);
    const timestamp = entry.day + "/" + (Number.isFinite(eventTime) ? new Date(eventTime).toISOString() : "");
    const result = usage.get(entry.foodId) ?? { count: 0, latest: "", exactAt: "", quantity: null, unit: "" };
    result.count++;
    if (timestamp > result.latest) result.latest = timestamp;
    if (exact && timestamp > result.exactAt) {
      result.exactAt = timestamp;
      result.quantity = entry.quantity;
      result.unit = entry.unit;
    }
    usage.set(entry.foodId, result);
  }
  return usage;
}

export function rankFoods(pages: Awaited<ReturnType<Notion["query"]>>, usage: ReturnType<typeof foodUsage>) {
  return pages.map(foodItem).sort((a, b) => {
    const entryA = usage.get(a.id), entryB = usage.get(b.id);
    return Number(!!entryB) - Number(!!entryA) ||
      (entryB?.latest.slice(0, 10) ?? "").localeCompare(entryA?.latest.slice(0, 10) ?? "") ||
      (entryB?.count ?? 0) - (entryA?.count ?? 0) ||
      Number(b.favorite) - Number(a.favorite) || b.mentions - a.mentions || a.name.localeCompare(b.name);
  }).map(food => {
    const use = usage.get(food.id);
    return { ...food, suggested: use?.unit === food.unit && use.quantity ? use.quantity : food.typical };
  });
}

export async function nutritionDays(notion: Notion, sources: Sources, start: string, end: string,
  entriesInRange = range(notion, sources.entries, start, end)) {
  const [records, logs] = await Promise.all([entriesInRange, range(notion, sources.daily, start, end)]);
  const entries = groupBy(records.map(entryItem), entry => entry.day);
  const dailyLogs = groupBy(logs, page => dayOf(page.properties.Datum?.date?.start));
  const days = [];
  for (let day = end; day >= start; day = shift(day, -1)) {
    const items = entries.get(day) ?? [];
    const matchingLogs = dailyLogs.get(day) ?? [];
    days.push({ ...summarize(day, items, matchingLogs[0]), duplicateDay: matchingLogs.length > 1, entries: items });
  }
  return days;
}

const normalize = (value: string) => value.normalize("NFKD").replace(/\p{Diacritic}/gu, "").toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, " ");
export async function findNutritionFoods(notion: Notion, sources: Sources, queries: string[], ids: string[], limit: number) {
  const end = today();
  const [pages, recent] = await Promise.all([notion.query(sources.catalog), range(notion, sources.entries, shift(end, -29), end)]);
  const usage = foodUsage(recent, true);
  const foods = rankFoods(pages, usage).map(food => ({
    ...food, recentCount: usage.get(food.id)?.count ?? 0, lastConsumedDay: usage.get(food.id)?.latest.slice(0, 10) ?? null,
  }));
  return {
    retrieved: ids.flatMap(id => foods.filter(food => food.id === id)),
    missingIds: ids.filter(id => !foods.some(food => food.id === id)),
    searches: queries.map(query => {
      const terms = normalize(query).split(/\s+/).filter(Boolean);
      const matches = foods.filter(food => {
        const name = normalize([food.name, food.brand, food.category].join(" "));
        return terms.every(term => name.includes(term));
      });
      return { query, total: matches.length, items: matches.slice(0, limit) };
    }),
  };
}

const round = (value: number) => Math.round(value * 100) / 100;
const med = (ordered: number[]) => ordered.length % 2 ? ordered[Math.floor(ordered.length / 2)]
  : (ordered[ordered.length / 2 - 1] + ordered[ordered.length / 2]) / 2;
const consumptionKey = (entry: ReturnType<typeof entryItem>) => JSON.stringify([entry.foodId ?? entry.name, entry.unit]);

function consumedFoods(entries: ReturnType<typeof entryItem>[]) {
  return [...groupBy(entries, consumptionKey).values()].map(group => {
    const first = group[0];
    const quantities = group.flatMap(entry => entry.quantity === null ? [] : [entry.quantity]).sort((a, b) => a - b);
    return { foodId: first.foodId, name: first.name, unit: first.unit, entries: group.length, entriesWithQuantity: quantities.length,
      days: new Set(group.map(entry => entry.day)).size, totalQuantity: quantities.length ? round(quantities.reduce((a, b) => a + b, 0)) : null,
      medianQuantity: quantities.length ? round(med(quantities)) : null,
      estimatedEntries: group.filter(entry => entry.quantityStatus === "Geschätzt" || entry.source === "Schätzung" || entry.loggedQuantity?.estimated).length };
  }).sort((a, b) => b.entries - a.entries || a.name.localeCompare(b.name) || a.unit.localeCompare(b.unit));
}

function coConsumption(days: Iterable<ReturnType<typeof entryItem>[]>) {
  const pairs = new Map<string, { foods: Array<{ foodId: string | null; name: string }>; days: number }>();
  for (const day of days) {
    const distinct = [...new Map(day.map(entry => [JSON.stringify(entry.foodId ?? entry.name), { foodId: entry.foodId, name: entry.name }])).entries()]
      .sort(([a], [b]) => a.localeCompare(b));
    for (const [index, [first, a]] of distinct.entries()) for (const [second, b] of distinct.slice(index + 1)) {
      const key = JSON.stringify([first, second]);
      const pair = pairs.get(key) ?? { foods: [a, b], days: 0 };
      pair.days++;
      pairs.set(key, pair);
    }
  }
  return [...pairs.values()].filter(pair => pair.days >= 2).sort((a, b) => b.days - a.days).slice(0, 12);
}

export async function readNutrition(notion: Notion, sources: Sources, start: string, end: string,
  options: { includeEntries: boolean; includeFrequent: boolean; entryLimit: number; entryOffset: number;
    userId?: string; consumedAfter?: string; consumedBefore?: string; foodIds?: string[]; foodQuery?: string;
    timeWindows?: { after: string; before: string }[]; includeFoodTotals?: boolean;
    foodLimit?: number; foodOffset?: number }) {
  validDay(start);
  validDay(end);
  if (start > end || end > shift(start, 365)) throw new HttpError(400, "Choose an inclusive date range of up to 366 days.");
  const recentEnd = today(), recentStart = shift(recentEnd, -29);
  const recentEntries = options.includeFrequent ? range(notion, sources.entries, recentStart, recentEnd) : undefined;
  const [days, targets, catalog, recent] = await Promise.all([
    nutritionDays(notion, sources, start, end, start >= recentStart && end <= recentEnd ? recentEntries : undefined),
    readGoals(notion, sources.goals),
    options.includeFrequent ? notion.query(sources.catalog) : [],
    recentEntries ?? [],
  ]);
  const history = options.userId ? targetHistory(options.userId, sources.goals) : [];
  const daily = days.map(({ entries, ...day }) => {
    const version = history.findLast(item => item.effectiveDay <= day.day);
    const dayTargets = day.day === today() ? targets : version?.targets ?? targets;
    return {
      ...day, url: `https://app.dacho.me/nutrition?date=${day.day}`, ...(options.userId && { targetValues: dayTargets,
        targetSource: day.day === today() ? "current" : version ? "recorded" : "current_reference" }),
      status: !day.count ? "untracked" : day.completeness === "Vollständig" ? "complete"
        : day.completeness === "Wahrscheinlich vollständig" ? "probably_complete" : "incomplete",
      remaining: Object.fromEntries(macroKeys.map(key => [
        key, day.totals[key] === null && day.count ? null : round(dayTargets[key] - (day.totals[key] ?? 0)),
      ])),
    };
  });
  const averages = (items: typeof daily) => Object.fromEntries(macroKeys.map(key => {
    const values = items.flatMap(day => day.totals[key] === null ? [] : [day.totals[key]]);
    return [key, { average: values.length ? round(values.reduce((sum, value) => sum + value, 0) / values.length) : null, days: values.length }];
  }));
  const tracked = daily.filter(day => day.count > 0);
  const completed = tracked.filter(day => day.status === "complete" || day.status === "probably_complete");
  const entries = days.flatMap(day => day.entries.sort((a, b) =>
    (Date.parse(b.consumedAt ?? b.createdAt) || 0) - (Date.parse(a.consumedAt ?? a.createdAt) || 0) || a.id.localeCompare(b.id)));
  const lower = options.consumedAfter ? Date.parse(options.consumedAfter) : -Infinity;
  const upper = options.consumedBefore ? Date.parse(options.consumedBefore) : Infinity;
  if (lower >= upper) throw new HttpError(400, "consumedAfter must precede consumedBefore.");
  const windows = (options.timeWindows ?? []).map(window => ({ after: Date.parse(window.after), before: Date.parse(window.before) }));
  if (windows.some(window => window.after >= window.before)) throw new HttpError(400, "In each time window, after must precede before.");
  const filterTime = !!(options.consumedAfter || options.consumedBefore || windows.length);
  const foodTerms = normalize(options.foodQuery ?? "").split(/\s+/).filter(Boolean);
  const selected = entries.filter(entry => (!options.foodIds?.length || (!!entry.foodId && options.foodIds.includes(entry.foodId))) &&
    foodTerms.every(term => normalize(entry.name).includes(term)));
  const matched = filterTime ? selected.filter(entry => {
    if (!entry.consumedAt) return false;
    const timestamp = Date.parse(entry.consumedAt);
    return timestamp >= lower && timestamp < upper && (!windows.length || windows.some(window => timestamp >= window.after && timestamp < window.before));
  }) : selected;
  const foodTotals = options.includeFoodTotals ? consumedFoods(matched) : undefined;
  const foodOffset = options.foodOffset ?? 0, foodLimit = options.foodLimit ?? 30;
  const recentPortions = options.includeFrequent ? consumedFoods(recent.map(entryItem)) : [];
  const contributors = [...groupBy(entries, entry => entry.foodId ?? entry.name).values()].map(items => ({
    name: items[0].name, foodId: items[0].foodId, entries: items.length,
    protein: round(items.reduce((sum, entry) => sum + (entry.macros.protein ?? 0), 0)),
    entriesWithProtein: items.filter(entry => entry.macros.protein !== null).length,
  })).filter(item => item.entriesWithProtein > 0).sort((a, b) => b.protein - a.protein).slice(0, 10);

  const usage = foodUsage(recent, true);
  const frequent = options.includeFrequent
    ? rankFoods(catalog, usage).filter(food => usage.has(food.id))
      .sort((a, b) => usage.get(b.id)!.count - usage.get(a.id)!.count).slice(0, 12)
      .map(food => ({ ...food, recentCount: usage.get(food.id)!.count, lastConsumedDay: usage.get(food.id)!.latest.slice(0, 10),
        typicalLoggedQuantity: recentPortions.find(item => item.foodId === food.id && item.unit === food.unit)?.medianQuantity ?? null }))
    : undefined;
  const next = options.entryOffset + options.entryLimit;
  return {
    start, end, timezone: "Europe/Vienna", targets, days: daily,
    averages: { tracked: averages(tracked), completed: averages(completed) },
    counts: { tracked: tracked.length, completed: completed.length,
      untracked: daily.length - tracked.length, incomplete: tracked.length - completed.length },
    topProteinFoods: contributors,
    ...(options.includeEntries && { entries: matched.slice(options.entryOffset, next).map(({ bookingId: _booking, ...entry }) => entry), entryCount: matched.length,
      nextEntryOffset: next < matched.length ? next : null }),
    ...(foodTotals && { foodTotals: foodTotals.slice(foodOffset, foodOffset + foodLimit), foodTotalCount: foodTotals.length,
      nextFoodOffset: foodOffset + foodLimit < foodTotals.length ? foodOffset + foodLimit : null }),
    ...(frequent && { frequentFoods: frequent, frequentlySameDay: coConsumption(groupBy(recent.map(entryItem), entry => entry.day).values()) }),
    ...(filterTime && { unknownTimeEntries: selected.filter(entry => !entry.consumedAt).length }),
  };
}
