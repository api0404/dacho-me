import { plain, type Page } from "../integrations/notion/client.js";

export const normalize = (value: string) => value.normalize("NFKD").replace(/\p{Diacritic}/gu, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const field = (page: Page, name: string) => {
  const item = page.properties[name];
  return (item?.select?.name ?? plain(item?.rich_text ?? item?.title)).trim();
};
const quantity = (page: Page, name: string) => {
  const value = page.properties[name]?.number;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};
const timestamp = (value: unknown) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
function metadata(value: string): Record<string, unknown> {
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch { /* Older entries may have no structured metadata. */ }
  return {};
}
const string = (value: unknown) => typeof value === "string" ? value.trim() : "";
function groupBy<K, T>(items: Iterable<T>, key: (value: T) => K) {
  const groups = new Map<K, T[]>();
  for (const item of items) {
    const id = key(item);
    const group = groups.get(id);
    if (group) group.push(item);
    else groups.set(id, [item]);
  }
  return groups;
}
const weekdays = ["montag", "dienstag", "mittwoch", "donnerstag", "freitag", "samstag", "sonntag"];
const vienna = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna", dateStyle: "short" });

export function programFrom(pages: Page[]) {
  const slots = pages.filter(page => page.properties.Aktiv?.checkbox === true)
    .map(page => ({
      id: page.id, name: field(page, "Übung"), alias: field(page, "Boostcamp-Name"),
      day: field(page, "Trainingstag"), weekday: field(page, "Wochentag"), order: quantity(page, "Reihenfolge"),
      sets: quantity(page, "Sätze"), reps: [quantity(page, "Wdh min"), quantity(page, "Wdh max")] as const,
      rir: [quantity(page, "RIR min"), quantity(page, "RIR max")] as const,
      muscle: field(page, "Primärgruppe"), perSide: page.properties["Je Seite"]?.checkbox === true,
      technique: page.properties.Technikfokus?.checkbox === true,
      note: field(page, "Notiz"), version: field(page, "Planversion"),
    })).filter(slot => slot.name && slot.day);
  const days = [...groupBy(slots, slot => slot.day)].map(([name, exercises]) => ({
    name, weekday: exercises[0].weekday,
    sets: exercises.every(slot => slot.sets !== null) ? exercises.reduce((sum, slot) => sum + slot.sets!, 0) : null,
    slots: exercises.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity) || a.name.localeCompare(b.name)),
  })).sort((a, b) => {
    const rank = (value: string) => (weekdays.indexOf(normalize(value)) + 1 || 8);
    return rank(a.weekday) - rank(b.weekday) || a.name.localeCompare(b.name);
  });
  const versions = [...new Set(slots.map(slot => slot.version).filter(Boolean))].sort();
  return {
    days, versions, omitted: pages.filter(page => page.properties.Aktiv?.checkbox).length - slots.length,
    sets: days.length && days.every(day => day.sets !== null) ? days.reduce((sum, day) => sum + day.sets!, 0) : null,
  };
}

type Program = ReturnType<typeof programFrom>;
type Slot = Program["days"][number]["slots"][number];
type Mode = "barbell" | "dumbbell" | "equipment" | "bodyweight" | "weighted" | "assisted" | "logged";
const matches = (slot: Slot, names: string[]) => names.some(name => name && [normalize(slot.name), normalize(slot.alias)].includes(name));

function logRow(page: Page) {
  const source = metadata(field(page, "Boostcamp-Quelle"));
  const exercise = field(page, "Übung") || string(source.exercise) || string(source.source_name);
  const date = timestamp(page.properties.Datum?.date?.start);
  const completedAt = timestamp(source.completed_at);
  if (!exercise) return null;
  const startedAt = date && date.length > 10 ? date : null;
  const day = date && (startedAt ? vienna.format(new Date(startedAt)) : date);
  const workout = string(source.workout_id) || string(source.workout);
  const id = field(page, "Boostcamp-ID") || page.id;
  const note = field(page, "Notiz");
  const load = quantity(page, "Gewicht (kg)");
  const modes: [RegExp, Mode][] = [
    [/unterstütz|assist/i, "assisted"], [/zusatzgewicht zum körpergewicht/i, "weighted"],
    [/körpergewicht|bodyweight/i, "bodyweight"],
    [/langhantel|\bbarbell\b/i, "barbell"], [/kurzhantel|\bdumbbell\b/i, "dumbbell"],
    [/gerätewert|\bmachine\b|\bcable\b/i, "equipment"],
  ];
  const mode = modes.find(([pattern]) => pattern.test(exercise + "\n" + note))?.[1] ?? "logged";
  const perSide = /wiederholungen je seite|per (?:side|leg)/i.test(note);
  const rawSetType = normalize(field(page, "Satztyp") || string(source.set_type));
  const setType = ["warm up", "warmup", "aufwarmsatz"].includes(rawSetType) ? "warmup"
    : ["work", "working", "arbeitssatz"].includes(rawSetType) ? "working" : null;
  const names = [normalize(exercise), normalize(string(source.source_name))];
  // Keep types of load, per-side conventions, and distinct source exercise IDs separate.
  const series = JSON.stringify([names[0], string(source.exercise_id), mode, perSide]);
  return {
    durationSeconds: typeof source.duration_seconds === "number" && Number.isSafeInteger(source.duration_seconds)
      && source.duration_seconds > 0 ? source.duration_seconds : null,
    session: workout ? "workout:" + workout : completedAt ? "end:" + completedAt : startedAt ? "start:" + startedAt : "set:" + page.id,
    id, pageId: page.id, exercise, series, names,
    workoutAnchor: string(source.workout), exerciseSourceId: string(source.exercise_id), setSourceId: string(source.set_id),
    setSignature: Array.isArray(source.signature) ? source.signature : null, startedAt, completedAt, day, note, load, mode, perSide,
    split: field(page, "Trainingstag"), title: string(source.title), program: string(source.program),
    exerciseOrder: typeof source.exercise_order === "number" && Number.isSafeInteger(source.exercise_order) && source.exercise_order > 0
      ? source.exercise_order : null,
    order: quantity(page, "Satznummer") ?? (typeof source.order === "number" ? source.order : null),
    setType, reps: quantity(page, "Wiederholungen"), rir: quantity(page, "RIR"),
  };
}

type Row = NonNullable<ReturnType<typeof logRow>>;
function unanimous(values: (string | null)[]) {
  const unique = [...new Set(values.filter(Boolean))];
  return unique.length === 1 ? unique[0] : null;
}

export function sessionsFrom(pages: Page[], program: Program) {
  const dedup = new Map<string, Row>();
  const newestFirst = [...pages].sort((a, b) => b.last_edited_time.localeCompare(a.last_edited_time));
  for (const page of newestFirst) {
    const row = logRow(page);
    if (row && !dedup.has(row.id)) dedup.set(row.id, row);
  }
  const sessions = [...groupBy(dedup.values(), row => row.session)].map(([id, rows]) => {
    const groups = [...groupBy(rows, row => row.series)];
    const sourceSetKey = (row: Row) => row.exerciseSourceId && row.setSourceId
      ? JSON.stringify([row.exerciseSourceId, row.setSourceId]) : "";
    const sourceCounts = new Map<string, number>();
    for (const row of rows) {
      const key = sourceSetKey(row);
      if (key) sourceCounts.set(key, (sourceCounts.get(key) ?? 0) + 1);
    }
    const mediaIdentity = (row: Row) => sourceCounts.get(sourceSetKey(row)) === 1
      ? JSON.stringify([row.workoutAnchor, row.exerciseSourceId, row.setSourceId])
      : JSON.stringify([row.workoutAnchor, row.exerciseSourceId, row.setSourceId, row.setSignature]);

    const rawDay = unanimous(rows.map(row => row.split));
    const titleDay = unanimous(rows.map(row => program.days.find(day => normalize(day.name) === normalize(row.title))?.name ?? null));
    const scores = program.days.map(day => ({
      day, matched: groups.filter(([, sets]) => day.slots.some(slot => matches(slot, sets[0].names))).length,
    })).sort((a, b) => b.matched - a.matched);
    const best = scores[0];
    const inferred = best && best.matched >= 3 && best.matched / groups.length >= 0.7 &&
      best.matched - (scores[1]?.matched ?? 0) >= 2 ? best.day.name : null;
    const conflicts = new Set(rows.map(row => row.split).filter(Boolean)).size > 1;
    const split = conflicts ? null : rawDay || titleDay || inferred;
    const day = unanimous(rows.map(row => row.day));
    const startedAt = unanimous(rows.map(row => row.startedAt));
    const completedAt = unanimous(rows.map(row => row.completedAt));
    const durations = [...new Set(rows.map(row => row.durationSeconds).filter(value => value !== null))];
    const durationSeconds = durations.length === 1 ? durations[0] : null;
    const current = program.days.find(planDay => planDay.name === split);
    const exercises = groups.map(([series, sets]) => {
      const first = sets[0];
      const candidates = current?.slots.filter(slot => matches(slot, first.names)) ?? [];
      const candidate = candidates[0];
      const target = candidates.length === 1 && day && /^\d{4}-\d{2}-\d{2}$/.test(candidate.version) && day >= candidate.version
        ? candidate : null;
      const recorded = [...new Set(sets.map(row => row.exerciseOrder))];
      return {
        recordedOrder: recorded.length === 1 ? recorded[0] : null,
        planOrder: candidates.length === 1 ? candidate.order : null,
        series, mediaExerciseId: first.exerciseSourceId ? JSON.stringify([first.exerciseSourceId, first.mode, first.perSide]) : null, aliases: first.names, name: first.exercise, mode: first.mode, perSide: first.perSide, target,
        sets: sets.sort((a, b) => (a.order ?? Infinity) - (b.order ?? Infinity)).map(row => ({
          id: row.id, pageId: row.pageId,
          mediaIdentity: mediaIdentity(row),
          order: row.order, load: row.load, reps: row.reps, setType: row.setType, rir: row.rir, note: row.note,
        })),
      };
    });
    const orderSource = exercises.every(exercise => exercise.recordedOrder !== null) ? "boostcamp"
      : exercises.some(exercise => exercise.planOrder !== null) ? "program" : "alphabetical";
    exercises.sort((a, b) => {
      const rank = (exercise: typeof a) => orderSource === "boostcamp" ? exercise.recordedOrder
        : orderSource === "program" ? exercise.planOrder : null;
      return (rank(a) ?? Infinity) - (rank(b) ?? Infinity) || a.name.localeCompare(b.name);
    });
    return {
      id, mediaSessionId: unanimous(rows.map(row => row.workoutAnchor)), day, orderSource, startedAt, completedAt, durationSeconds, split, inferred: !!split && !rawDay && !titleDay,
      title: unanimous(rows.map(row => row.title)), program: unanimous(rows.map(row => row.program)),
      count: rows.length, exercises,
    };
  }).sort((a, b) => (b.startedAt ?? b.day ?? "").localeCompare(a.startedAt ?? a.day ?? ""));
  return { sessions, omitted: pages.length - dedup.size };
}
