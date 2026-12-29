import type { IconName } from "./icons";
import { formatWeight } from "./format.ts";
import { normalizePath, routeForPath } from "./page.ts";
import { normalizeSearch } from "./searchText.ts";
import type { ModuleGrants } from "./types";

export type PaletteGrant = keyof ModuleGrants | "admin";
/** Whether the signed-in account may open something that needs this grant. */
export type PaletteAccess = (grant: PaletteGrant) => boolean;

interface PaletteTarget {
  title: string;
  href: string;
  /** Other words people search for, in German and English. */
  keywords?: readonly string[];
  icon?: IconName;
}
/** What a module registers: its page, the sections inside it and its days. */
export interface PaletteModule extends PaletteTarget {
  icon: IconName;
  /** Any of these is enough. Defaults to what the route itself requires. */
  grants?: readonly PaletteGrant[];
  sections?: readonly PaletteTarget[];
  dayHref?: (day: string) => string;
}
export interface PaletteEntry {
  /** Stored on the device for recent pages, so it has to stay the same. */
  id: string;
  title: string;
  /** Titles of the pages above this one, outermost first. */
  parents: readonly string[];
  href: string;
  icon: IconName;
  keywords: readonly string[];
  visible: (allowed: PaletteAccess) => boolean;
  dayHref?: (day: string) => string;
}
export interface PaletteRow {
  key: string;
  parents: readonly string[];
  title: string;
  icon: IconName;
  /** Opens at once. A row without an address logs something, after a review. */
  href?: string;
  foodId?: string;
  weight?: number;
  detail?: string;
}
export interface PaletteFood {
  id: string;
  name: string;
  brand: string;
  category: string;
  uses?: number;
}
export interface PaletteVisits {
  recent: string[];
  counts: Record<string, number>;
}

/** Every module follows the permission of its route unless it names its own. */
export function paletteEntries(module: PaletteModule): PaletteEntry[] {
  const route = routeForPath(new URL(module.href, "https://app").pathname);
  const visible = (allowed: PaletteAccess) =>
    module.grants
      ? module.grants.some(allowed)
      : (!route?.admin || allowed("admin")) &&
        (!route?.module || allowed(route.module));
  return [
    {
      id: module.href,
      title: module.title,
      parents: [],
      href: module.href,
      icon: module.icon,
      keywords: module.keywords ?? [],
      visible,
      dayHref: module.dayHref,
    },
    ...(module.sections ?? []).map((section) => ({
      id: section.href,
      title: section.title,
      parents: [module.title],
      href: section.href,
      icon: section.icon ?? module.icon,
      keywords: section.keywords ?? [],
      visible,
    })),
  ];
}

// Lower is better. The order is exact, start of a word, middle of a word.
const EXACT = 0,
  START = 1,
  MIDDLE = 2,
  // Only the page above matches: "activity" lists its sections after everything else.
  PARENT = 3;

function termRank(words: readonly string[], term: string) {
  if (words.some((word) => word.startsWith(term))) return START;
  // One letter in the middle of a word matches nearly everything.
  return term.length > 1 && words.some((word) => word.includes(term))
    ? MIDDLE
    : undefined;
}
/** How well an entry matches, or undefined when it does not. */
export function paletteRank(
  entry: Pick<PaletteEntry, "title" | "parents" | "keywords">,
  query: string,
) {
  const wanted = normalizeSearch(query);
  if (!wanted) return undefined;
  // With one letter a synonym would match for no visible reason.
  const names = [entry.title, ...(wanted.length > 1 ? entry.keywords : [])].map(
    normalizeSearch,
  );
  const parents = entry.parents.map(normalizeSearch);
  if (
    names.includes(wanted) ||
    (parents.length && [...parents, names[0]].join(" ") === wanted)
  )
    return EXACT;
  const own = names.flatMap((name) => name.split(" "));
  const above = parents.flatMap((name) => name.split(" "));
  let rank = EXACT,
    ownMatch = false;
  for (const term of wanted.split(" ")) {
    const match = termRank(own, term);
    if (match !== undefined) ownMatch = true;
    const found = match ?? termRank(above, term);
    if (found === undefined) return undefined;
    rank = Math.max(rank, found);
  }
  return ownMatch ? rank : PARENT;
}

const row = (entry: PaletteEntry): PaletteRow => ({
  key: entry.id,
  parents: entry.parents,
  title: entry.title,
  href: entry.href,
  icon: entry.icon,
});
const foodRow = (food: PaletteFood): PaletteRow => ({
  key: "food:" + food.id,
  parents: [],
  title: food.name,
  icon: "foodCapture",
  foodId: food.id,
  detail: food.brand,
});
const weightWords =
  "body ?weight|weight|weigh|korpergewicht|koerpergewicht|gewicht|wiege";
const weightPattern = new RegExp(
  `^(?:(?:${weightWords}) ?:? ?(\\d{1,3}(?:[.,]\\d{1,2})?) ?(?:kg|kilo)?` +
    `|(\\d{1,3}(?:[.,]\\d{1,2})?) ?(?:kg|kilo)(?: (?:${weightWords}))?` +
    `|(\\d{1,3}(?:[.,]\\d{1,2})?) (?:${weightWords}))$`,
);
/** "weight 77.65kg", "gewicht 77,65" or "77.65 kg". A bare number is not a weight. */
export function parseWeight(query: string): number | undefined {
  const text = query
    .normalize("NFKD")
    .replace(/\p{Diacritic}/gu, "")
    .toLowerCase()
    .trim()
    .replace(/\s+/g, " ");
  const match = weightPattern.exec(text);
  const value = Number(
    (match?.[1] ?? match?.[2] ?? match?.[3])?.replace(",", "."),
  );
  return value >= 1 ? value : undefined;
}
// Neither pages nor foods can push the other out of the list completely.
const PAGES = 6,
  FOODS = 6,
  PAGES_ALONE = 8,
  RESULTS = 10,
  RECENT = 6,
  FREQUENT = 4;

/**
 * Matching pages and days: best match first, then what is opened most often,
 * then titles before synonyms.
 */
export function searchPalette(
  entries: readonly PaletteEntry[],
  query: string,
  options: {
    today: string;
    counts: PaletteVisits["counts"];
    dayLabel: (day: string) => string;
    /** Undefined without access to Nutrition or before the foods are loaded. */
    foods?: readonly PaletteFood[];
    /** Whether a typed weight may be logged. */
    weight?: boolean;
  },
): { rows: PaletteRow[]; selected: number } {
  const found: {
    row: PaletteRow;
    rank: number;
    count: number;
    synonym: number;
  }[] = [];
  const day = parseDay(query, options.today);
  for (const entry of entries) {
    const count = options.counts[entry.id] ?? 0;
    const rank = paletteRank(entry, query);
    if (rank !== undefined)
      found.push({
        row: row(entry),
        rank,
        count,
        synonym:
          paletteRank({ ...entry, keywords: [] }, query) === rank ? 0 : 1,
      });
    if (day && entry.dayHref)
      found.push({
        row: {
          key: entry.id + "@" + day.day,
          parents: [entry.title],
          title: options.dayLabel(day.day),
          href: entry.dayHref(day.day),
          icon: "calendar",
        },
        rank: day.exact ? EXACT : START,
        count,
        synonym: 0,
      });
  }
  // Array sorting is stable, so equal matches keep the order of the register.
  const order = (a: (typeof found)[number], b: (typeof found)[number]) =>
    a.rank - b.rank || b.count - a.count || a.synonym - b.synonym;
  const foods: typeof found = [];
  for (const food of options.foods ?? []) {
    const rank = paletteRank(
      {
        title: food.name,
        keywords: food.brand ? [food.brand] : [],
        parents: food.category ? [food.category] : [],
      },
      query,
    );
    if (rank !== undefined)
      foods.push({
        row: foodRow(food),
        rank,
        count: food.uses ?? 0,
        synonym: 0,
      });
  }
  const best = [
    ...found.sort(order).slice(0, foods.length ? PAGES : PAGES_ALONE),
    ...foods.sort(order).slice(0, FOODS),
  ]
    .sort(order)
    .slice(0, RESULTS);
  const rows = best.map((item) => item.row);
  const weight = options.weight ? parseWeight(query) : undefined;
  if (weight !== undefined)
    return {
      rows: [
        {
          key: "weight:" + weight,
          parents: [],
          title: formatWeight(weight) + " kg",
          icon: "weight",
          weight,
          detail: "Body weight",
        },
        ...rows,
      ],
      selected: 0,
    };
  const wanted = normalizeSearch(query);
  // A new food is only offered when none matches, and it opens the empty form.
  if (options.foods && !foods.length && !day && /\p{Letter}{2}/u.test(wanted))
    if (best[0]?.rank !== EXACT)
      rows.push({
        key: "new-food",
        parents: [],
        title: "New food “" + query.trim() + "”",
        href: newFoodHref(query),
        icon: "add",
      });
  // Rice, cooked or dry: equally good foods are for the person to tell apart.
  const ambiguous =
    !!best[0]?.row.foodId &&
    foods.filter((food) => food.rank === best[0].rank).length > 1;
  return { rows, selected: ambiguous || !rows.length ? -1 : 0 };
}
/** Opens the form for a new food with its name filled in. Saving stays a separate step. */
export const newFoodHref = (name: string) =>
  "/nutrition?" +
  new URLSearchParams({ action: "new-food", name: name.trim().slice(0, 100) }) +
  "#foods";
/** What someone logs most, shown before they type. */
export const frequentFoods = (foods: readonly PaletteFood[]): PaletteRow[] =>
  foods
    .filter((food) => food.uses)
    .sort((a, b) => b.uses! - a.uses!)
    .slice(0, FREQUENT)
    .map(foodRow);

/** Recently visited pages without the current one, or the main pages at first. */
export function recentPalette(
  entries: readonly PaletteEntry[],
  visits: PaletteVisits,
  current?: string,
  limit = RECENT,
): { rows: PaletteRow[]; recent: boolean } {
  const byId = new Map(entries.map((entry) => [entry.id, entry]));
  const recent = visits.recent
    .filter((id) => id !== current)
    .flatMap((id) => byId.get(id) ?? [])
    .slice(0, limit);
  if (recent.length) return { rows: recent.map(row), recent: true };
  return {
    rows: entries
      .filter((entry) => !entry.parents.length && entry.id !== current)
      .slice(0, limit)
      .map(row),
    recent: false,
  };
}

/** The registered page behind an address. Record ids and dates are ignored. */
export function entryForUrl(entries: readonly PaletteEntry[], url: URL) {
  let best: PaletteEntry | undefined,
    score = -1;
  for (const entry of entries) {
    const target = new URL(entry.href, url.origin);
    if (normalizePath(target.pathname) !== normalizePath(url.pathname))
      continue;
    const parameters = [...target.searchParams];
    if (
      parameters.some(([key, value]) => url.searchParams.get(key) !== value) ||
      (target.hash && target.hash !== url.hash)
    )
      continue;
    const specific = parameters.length * 2 + (target.hash ? 1 : 0);
    if (specific > score) {
      best = entry;
      score = specific;
    }
  }
  return best;
}

export const noVisits = (): PaletteVisits => ({ recent: [], counts: {} });
const KEPT = 12,
  MANY = 200;
export function recordVisit(visits: PaletteVisits, id: string): PaletteVisits {
  const counts = { ...visits.counts, [id]: (visits.counts[id] ?? 0) + 1 };
  // Halving lets new habits overtake old ones.
  if (counts[id] > MANY)
    for (const key of Object.keys(counts))
      counts[key] = Math.floor(counts[key] / 2);
  return {
    recent: [id, ...visits.recent.filter((item) => item !== id)].slice(0, KEPT),
    counts,
  };
}
/** Stored visits, reduced to pages that still exist. */
export function restoreVisits(
  value: unknown,
  known: ReadonlySet<string>,
): PaletteVisits {
  const saved = (value ?? {}) as { recent?: unknown; counts?: unknown };
  const result = noVisits();
  if (Array.isArray(saved.recent))
    result.recent = [
      ...new Set(
        saved.recent.filter(
          (id): id is string => typeof id === "string" && known.has(id),
        ),
      ),
    ].slice(0, KEPT);
  if (saved.counts && typeof saved.counts === "object")
    for (const [id, count] of Object.entries(saved.counts))
      if (known.has(id) && Number.isInteger(count) && count > 0)
        result.counts[id] = Math.min(count, MANY);
  return result;
}

const DAY = 86_400_000;
const shift = (day: string, days: number) =>
  new Date(Date.parse(day + "T12:00:00Z") + days * DAY)
    .toISOString()
    .slice(0, 10);
const relativeDays: Record<string, number> = {
  heute: 0,
  today: 0,
  gestern: -1,
  yesterday: -1,
  vorgestern: -2,
};
// In the order of Date.getUTCDay().
const weekdays = [
  ["sonntag", "sunday"],
  ["montag", "monday"],
  ["dienstag", "tuesday"],
  ["mittwoch", "wednesday"],
  ["donnerstag", "thursday"],
  ["freitag", "friday"],
  ["samstag", "saturday"],
];
/** A real calendar day up to today, or undefined. */
function validDay(year: number, month: number, date: number, today: string) {
  const day = [
    String(year).padStart(4, "0"),
    String(month).padStart(2, "0"),
    String(date).padStart(2, "0"),
  ].join("-");
  const stamp = new Date(day + "T12:00:00Z");
  return !Number.isNaN(stamp.getTime()) &&
    stamp.toISOString().slice(0, 10) === day &&
    day <= today
    ? day
    : undefined;
}
/**
 * The day someone typed: "21.12", "21.12.2025", "2025-12-21", "gestern" or a
 * weekday. Without a year it is the latest such day that is not in the future.
 * `exact` is false while a word is still incomplete.
 */
export function parseDay(
  query: string,
  today: string,
): { day: string; exact: boolean } | undefined {
  const text = query.trim().toLowerCase();
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})$/.exec(text);
  if (iso) {
    const day = validDay(+iso[1], +iso[2], +iso[3], today);
    return day ? { day, exact: true } : undefined;
  }
  const dotted = /^(\d{1,2})\.\s*(\d{1,2})(?:\.\s*(\d{4}|\d{2})?)?$/.exec(text);
  if (dotted) {
    const [date, month] = [+dotted[1], +dotted[2]];
    if (dotted[3]) {
      const year = +dotted[3] + (dotted[3].length === 2 ? 2000 : 0);
      const day = validDay(year, month, date, today);
      return day ? { day, exact: true } : undefined;
    }
    // 29 February can be up to eight years back.
    for (let back = 0; back <= 8; back++) {
      const day = validDay(+today.slice(0, 4) - back, month, date, today);
      if (day) return { day, exact: true };
    }
    return undefined;
  }
  // Three letters are enough while typing, but only a full word is an exact match.
  if (!/^\p{Letter}{3,}$/u.test(text)) return undefined;
  const word = Object.keys(relativeDays).find((name) => name.startsWith(text));
  if (word)
    return { day: shift(today, relativeDays[word]), exact: word === text };
  const weekday = weekdays.findIndex((names) =>
    names.some((name) => name.startsWith(text)),
  );
  if (weekday < 0) return undefined;
  const now = new Date(today + "T12:00:00Z").getUTCDay();
  // On a Monday, "Monday" means a week ago; today has its own word.
  return {
    day: shift(today, -((now - weekday + 6) % 7) - 1),
    exact: weekdays[weekday].includes(text),
  };
}
