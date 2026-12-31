import { appOrigin } from "../../shared/origins.js";
import {
  accountTimezone,
  accountToday,
} from "../../shared/account-calendar.js";
import { HttpError } from "../../shared/errors.js";
import {
  catalog,
  dayStates,
  macroKeys,
  nutritionDayComplete,
  range,
  readGoals,
  shiftDay,
  summarize,
  targetHistory,
  type loggedPortions,
  validDay,
  type Entry,
  type Food,
} from "./data.js";
import { presentMapping, readMappings } from "./components.js";
import { presentOverrides } from "./food-nutrients.js";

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

export function foodUsage(entries: Entry[], includeEstimates = false) {
  const usage = new Map<
    string,
    {
      count: number;
      latest: string;
      exactAt: string;
      quantity: number | null;
      unit: string;
    }
  >();
  for (const entry of entries) {
    const exact =
      entry.quantityStatus === "Genau" && entry.source !== "Schätzung";
    if (!entry.foodId || (!exact && !includeEstimates)) continue;
    const eventTime = Date.parse(entry.consumedAt ?? entry.createdAt);
    const timestamp =
      entry.day +
      "/" +
      (Number.isFinite(eventTime) ? new Date(eventTime).toISOString() : "");
    const result = usage.get(entry.foodId) ?? {
      count: 0,
      latest: "",
      exactAt: "",
      quantity: null,
      unit: "",
    };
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

export function rankFoods(foods: Food[], usage: ReturnType<typeof foodUsage>) {
  return [...foods]
    .sort((a, b) => {
      const entryA = usage.get(a.id),
        entryB = usage.get(b.id);
      return (
        Number(!!entryB) - Number(!!entryA) ||
        (entryB?.latest.slice(0, 10) ?? "").localeCompare(
          entryA?.latest.slice(0, 10) ?? "",
        ) ||
        (entryB?.count ?? 0) - (entryA?.count ?? 0) ||
        Number(b.favorite) - Number(a.favorite) ||
        b.mentions - a.mentions ||
        a.name.localeCompare(b.name)
      );
    })
    .map((food) => {
      const use = usage.get(food.id);
      return {
        ...food,
        suggested:
          use?.unit === food.unit && use.quantity ? use.quantity : food.typical,
      };
    });
}

/** Recent use and up to four usual amounts, counted in pieces where that is how a food was logged. */
export function withUsualPortions<T extends Food>(
  foods: T[],
  usage: ReturnType<typeof foodUsage>,
  portions: Awaited<ReturnType<typeof loggedPortions>>,
) {
  const byFood = groupBy(portions, (portion) => portion.foodId);
  return foods.map((food) => ({
    ...food,
    uses: usage.get(food.id)?.count ?? 0,
    portions: (byFood.get(food.id) ?? [])
      .filter((portion) =>
        portion.pieces === null
          ? portion.unit === food.unit
          : food.amountPerPiece !== null,
      )
      .slice(0, 4)
      .map(({ pieces, quantity }) =>
        pieces === null ? { quantity } : { pieces },
      ),
  }));
}

export async function nutritionDays(
  user: string,
  start: string,
  end: string,
  entriesInRange = range(user, start, end),
) {
  const [records, logs] = await Promise.all([
    entriesInRange,
    dayStates(user, start, end),
  ]);
  const entries = groupBy(
    records.filter((entry) => entry.day >= start && entry.day <= end),
    (entry) => entry.day,
  );
  const dailyLogs = new Map(logs.map((record) => [record.day, record]));
  const days = [];
  for (let day = end; day >= start; day = shiftDay(day, -1)) {
    const items = entries.get(day) ?? [];
    days.push({ ...summarize(day, items, dailyLogs.get(day)), entries: items });
  }
  return days;
}

export const normalize = (value: string) =>
  value
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .replace(/[^\p{Letter}\p{Number}]+/gu, " ");
export async function findNutritionFoods(
  user: string,
  queries: string[],
  ids: string[],
  limit: number,
) {
  const end = await accountToday(user);
  const [pages, recent] = await Promise.all([
    catalog(user),
    range(user, shiftDay(end, -29), end),
  ]);
  const usage = foodUsage(recent, true);
  const foods = rankFoods(pages, usage).map((food) => ({
    ...food,
    recentCount: usage.get(food.id)?.count ?? 0,
    lastConsumedDay: usage.get(food.id)?.latest.slice(0, 10) ?? null,
  }));
  const retrieved = ids.flatMap((id) => foods.filter((food) => food.id === id));
  const searches = queries.map((query) => {
    const terms = normalize(query).split(/\s+/).filter(Boolean);
    const matches = foods.filter((food) => {
      const name = normalize([food.name, food.brand, food.category].join(" "));
      return terms.every((term) => name.includes(term));
    });
    return { query, total: matches.length, items: matches.slice(0, limit) };
  });
  const found = [
    ...new Set(
      [...retrieved, ...searches.flatMap((search) => search.items)].map(
        (food) => food.id,
      ),
    ),
  ];
  const [mappings, overrides] = await Promise.all([
    readMappings(user, found),
    presentOverrides(user, found),
  ]);
  const withMapping = (food: (typeof foods)[number]) => {
    const mapping = mappings.get(food.id);
    return {
      ...food,
      nutrientMapping: mapping ? presentMapping(mapping) : null,
      nutrientOverrides: overrides.get(food.id) ?? null,
    };
  };
  return {
    retrieved: retrieved.map(withMapping),
    missingIds: ids.filter((id) => !foods.some((food) => food.id === id)),
    searches: searches.map((search) => ({
      ...search,
      items: search.items.map(withMapping),
    })),
  };
}

const round = (value: number) => Math.round(value * 100) / 100;

/** The target recorded for a past day, or undefined when none was. */
const recordedTargets = (
  history: Awaited<ReturnType<typeof targetHistory>>,
  day: string,
) => history.findLast((item) => item.effectiveDay <= day)?.targets;

/** Adds the target that applied on each day; older days fall back to today's. */
export async function withDayTargets<T extends { day: string }>(
  user: string,
  days: T[],
) {
  const currentDay = await accountToday(user);
  const [current, history] = await Promise.all([
    readGoals(user),
    targetHistory(user),
  ]);
  return days.map((day) => ({
    ...day,
    targets:
      (day.day === currentDay
        ? undefined
        : recordedTargets(history, day.day)) ?? current,
  }));
}

function dayBalance(
  day: ReturnType<typeof summarize>,
  current: Awaited<ReturnType<typeof readGoals>>,
  history: Awaited<ReturnType<typeof targetHistory>>,
  currentDay: string,
) {
  const historical =
    day.day === currentDay ? undefined : recordedTargets(history, day.day);
  const targets = historical ?? current;
  const targetSource =
    day.day === currentDay
      ? "current"
      : historical
        ? "recorded"
        : "current_reference";
  const remaining = Object.fromEntries(
    macroKeys.map((key) => [
      key,
      day.totals[key] === null && day.count
        ? null
        : round(targets[key] - (day.totals[key] ?? 0)),
    ]),
  );
  return { ...day, targets, targetSource, remaining };
}

export async function readNutritionDayBalance(user: string, date: string) {
  const currentDay = await accountToday(user);
  const entries = await range(user, date, date);
  const [log] = await dayStates(user, date, date);
  const targets = await readGoals(user);
  const history = date === currentDay ? [] : await targetHistory(user);
  return dayBalance(
    summarize(date, entries, log),
    targets,
    history,
    currentDay,
  );
}

const med = (ordered: number[]) =>
  ordered.length % 2
    ? ordered[Math.floor(ordered.length / 2)]
    : (ordered[ordered.length / 2 - 1] + ordered[ordered.length / 2]) / 2;
const consumptionKey = (entry: Entry) =>
  JSON.stringify([entry.foodId ?? entry.name, entry.unit]);

function consumedFoods(entries: Entry[]) {
  return [...groupBy(entries, consumptionKey).values()]
    .map((group) => {
      const first = group[0];
      const quantities = group
        .flatMap((entry) => (entry.quantity === null ? [] : [entry.quantity]))
        .sort((a, b) => a - b);
      return {
        foodId: first.foodId,
        name: first.name,
        unit: first.unit,
        entries: group.length,
        entriesWithQuantity: quantities.length,
        days: new Set(group.map((entry) => entry.day)).size,
        totalQuantity: quantities.length
          ? round(quantities.reduce((a, b) => a + b, 0))
          : null,
        medianQuantity: quantities.length ? round(med(quantities)) : null,
        estimatedEntries: group.filter(
          (entry) =>
            entry.quantityStatus === "Geschätzt" ||
            entry.source === "Schätzung" ||
            entry.loggedQuantity?.estimated,
        ).length,
      };
    })
    .sort(
      (a, b) =>
        b.entries - a.entries ||
        a.name.localeCompare(b.name) ||
        a.unit.localeCompare(b.unit),
    );
}

function coConsumption(days: Iterable<Entry[]>) {
  const pairs = new Map<
    string,
    { foods: Array<{ foodId: string | null; name: string }>; days: number }
  >();
  for (const day of days) {
    const distinct = [
      ...new Map(
        day.map((entry) => [
          JSON.stringify(entry.foodId ?? entry.name),
          { foodId: entry.foodId, name: entry.name },
        ]),
      ).entries(),
    ].sort(([a], [b]) => a.localeCompare(b));
    for (const [index, [first, a]] of distinct.entries())
      for (const [second, b] of distinct.slice(index + 1)) {
        const key = JSON.stringify([first, second]);
        const pair = pairs.get(key) ?? { foods: [a, b], days: 0 };
        pair.days++;
        pairs.set(key, pair);
      }
  }
  return [...pairs.values()]
    .filter((pair) => pair.days >= 2)
    .sort((a, b) => b.days - a.days)
    .slice(0, 12);
}

export async function readNutrition(
  user: string,
  start: string,
  end: string,
  options: {
    includeEntries: boolean;
    includeFrequent: boolean;
    entryLimit: number;
    entryOffset: number;
    consumedAfter?: string;
    consumedBefore?: string;
    foodIds?: string[];
    foodQuery?: string;
    timeWindows?: { after: string; before: string }[];
    includeFoodTotals?: boolean;
    foodLimit?: number;
    foodOffset?: number;
    includeUntrackedDays?: boolean;
  },
) {
  validDay(start);
  validDay(end);
  if (start > end || end > shiftDay(start, 365))
    throw new HttpError(
      400,
      "Choose an inclusive date range of up to 366 days.",
    );
  const recentEnd = await accountToday(user),
    recentStart = shiftDay(recentEnd, -29);
  const recentEntries = options.includeFrequent
    ? range(user, recentStart, recentEnd)
    : undefined;
  const [days, targets, foods, recent, history] = await Promise.all([
    nutritionDays(
      user,
      start,
      end,
      start >= recentStart && end <= recentEnd ? recentEntries : undefined,
    ),
    readGoals(user),
    options.includeFrequent ? catalog(user) : [],
    recentEntries ?? [],
    targetHistory(user),
  ]);
  const daily = days.map(({ entries, ...day }) => {
    const { targets: targetValues, ...balance } = dayBalance(
      day,
      targets,
      history,
      recentEnd,
    );
    return {
      ...balance,
      url: `${appOrigin}/nutrition?date=${day.day}`,
      targetValues,
      status: !day.count
        ? "untracked"
        : day.completeness === "Vollständig"
          ? "complete"
          : day.completeness === "Wahrscheinlich vollständig"
            ? "probably_complete"
            : "incomplete",
    };
  });
  const averages = (items: typeof daily) =>
    Object.fromEntries(
      macroKeys.map((key) => {
        const values = items.flatMap((day) =>
          day.totals[key] === null ? [] : [day.totals[key]],
        );
        return [
          key,
          {
            average: values.length
              ? round(
                  values.reduce((sum, value) => sum + value, 0) / values.length,
                )
              : null,
            days: values.length,
          },
        ];
      }),
    );
  const tracked = daily.filter((day) => day.count > 0);
  // Long histories are mostly empty days for new accounts. Counts still report them.
  const omitUntracked = !(
    options.includeUntrackedDays ?? end <= shiftDay(start, 30)
  );
  const completed = tracked.filter((day) =>
    nutritionDayComplete(day.completeness),
  );
  const entries = days.flatMap((day) =>
    day.entries.sort(
      (a, b) =>
        (Date.parse(b.consumedAt ?? b.createdAt) || 0) -
          (Date.parse(a.consumedAt ?? a.createdAt) || 0) ||
        a.id.localeCompare(b.id),
    ),
  );
  const lower = options.consumedAfter
    ? Date.parse(options.consumedAfter)
    : -Infinity;
  const upper = options.consumedBefore
    ? Date.parse(options.consumedBefore)
    : Infinity;
  if (lower >= upper)
    throw new HttpError(400, "consumedAfter must precede consumedBefore.");
  const windows = (options.timeWindows ?? []).map((window) => ({
    after: Date.parse(window.after),
    before: Date.parse(window.before),
  }));
  if (windows.some((window) => window.after >= window.before))
    throw new HttpError(400, "In each time window, after must precede before.");
  const filterTime = !!(
    options.consumedAfter ||
    options.consumedBefore ||
    windows.length
  );
  const foodTerms = normalize(options.foodQuery ?? "")
    .split(/\s+/)
    .filter(Boolean);
  const selected = entries.filter(
    (entry) =>
      (!options.foodIds?.length ||
        (!!entry.foodId && options.foodIds.includes(entry.foodId))) &&
      foodTerms.every((term) => normalize(entry.name).includes(term)),
  );
  const matched = filterTime
    ? selected.filter((entry) => {
        if (!entry.consumedAt) return false;
        const timestamp = Date.parse(entry.consumedAt);
        return (
          timestamp >= lower &&
          timestamp < upper &&
          (!windows.length ||
            windows.some(
              (window) =>
                timestamp >= window.after && timestamp < window.before,
            ))
        );
      })
    : selected;
  const foodTotals = options.includeFoodTotals
    ? consumedFoods(matched)
    : undefined;
  const foodOffset = options.foodOffset ?? 0,
    foodLimit = options.foodLimit ?? 30;
  const recentPortions = options.includeFrequent ? consumedFoods(recent) : [];
  const contributors = [
    ...groupBy(entries, (entry) => entry.foodId ?? entry.name).values(),
  ]
    .map((items) => ({
      name: items[0].name,
      foodId: items[0].foodId,
      entries: items.length,
      protein: round(
        items.reduce((sum, entry) => sum + (entry.macros.protein ?? 0), 0),
      ),
      entriesWithProtein: items.filter((entry) => entry.macros.protein !== null)
        .length,
    }))
    .filter((item) => item.entriesWithProtein > 0)
    .sort((a, b) => b.protein - a.protein)
    .slice(0, 10);

  const usage = foodUsage(recent, true);
  const frequent = options.includeFrequent
    ? rankFoods(foods, usage)
        .filter((food) => usage.has(food.id))
        .sort((a, b) => usage.get(b.id)!.count - usage.get(a.id)!.count)
        .slice(0, 12)
        .map((food) => ({
          ...food,
          recentCount: usage.get(food.id)!.count,
          lastConsumedDay: usage.get(food.id)!.latest.slice(0, 10),
          typicalLoggedQuantity:
            recentPortions.find(
              (item) => item.foodId === food.id && item.unit === food.unit,
            )?.medianQuantity ?? null,
        }))
    : undefined;
  const next = options.entryOffset + options.entryLimit;
  return {
    start,
    end,
    timezone: await accountTimezone(user),
    targets,
    days: omitUntracked ? tracked : daily,
    untrackedDaysOmitted: omitUntracked,
    averages: { tracked: averages(tracked), completed: averages(completed) },
    counts: {
      tracked: tracked.length,
      completed: completed.length,
      untracked: daily.length - tracked.length,
      incomplete: tracked.length - completed.length,
    },
    topProteinFoods: contributors,
    ...(options.includeEntries && {
      entries: matched
        .slice(options.entryOffset, next)
        .map(({ bookingId: _booking, ...entry }) => entry),
      entryCount: matched.length,
      nextEntryOffset: next < matched.length ? next : null,
    }),
    ...(foodTotals && {
      foodTotals: foodTotals.slice(foodOffset, foodOffset + foodLimit),
      foodTotalCount: foodTotals.length,
      nextFoodOffset:
        foodOffset + foodLimit < foodTotals.length
          ? foodOffset + foodLimit
          : null,
    }),
    ...(frequent && {
      frequentFoods: frequent,
      frequentlySameDay: coConsumption(
        groupBy(recent, (entry) => entry.day).values(),
      ),
    }),
    ...(filterTime && {
      unknownTimeEntries: selected.filter((entry) => !entry.consumedAt).length,
    }),
  };
}
