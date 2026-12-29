import { createHash } from "node:crypto";
import type { Workout } from "../../domains/training/import-contract.js";
import {
  identity,
  number,
  object,
  rows,
  text,
  type JsonObject,
} from "./http.js";
type SetEntry = Workout["sets"][number];
type Report = (code: string, fields?: Record<string, string | number>) => void;
const normalized = (s: string) =>
  s
    .normalize("NFKC")
    .toLowerCase()
    .replace(/ß/g, "ss")
    .replace(/[^\p{L}\p{N}_]+/gu, "");
const exercises = [
  "Barbell Row",
  "Bench Press (Barbell)",
  "Bicep Curl (Dumbbell)",
  "Bulgarian Split Squat (Dumbbell)",
  "Chest Fly (Machine)",
  "Chest Press (Machine)",
  "Face Pull (Cable)",
  "Hanging Leg Raise",
  "High-Bar Squat (Barbell)",
  "Incline Bench Press (Barbell)",
  "Incline Curl (Dumbbell)",
  "Lat Pulldown",
  "Lateral Raise (Cable)",
  "Leg Extension",
  "Overhead Press (Dumbbell)",
  "Overhead Tricep Extension (Cable)",
  "Pallof Press",
  "Pull-Up (Neutral Grip)",
  "Reverse Lunge (Dumbbell)",
  "Romanian Deadlift (Barbell)",
  "Seated Hamstring Curl",
  "Seated Row (Machine)",
  "Single Leg Calf Raise (Weighted)",
  "Standing Calf Raise",
  "Tricep Extension (Cable)",
];
const pullUp = "Pull-Up (Neutral Grip)";
const assisted = [
  "Assisted Pull-Up (Neutral Grip)",
  "Pull-Up (Neutral Grip, Assisted)",
];
const unilateral = new Set([
  "Bulgarian Split Squat (Dumbbell)",
  "Pallof Press",
  "Reverse Lunge (Dumbbell)",
  "Single Leg Calf Raise (Weighted)",
]);
// Both arms work together here. An exercise note that says "Per side" would split
// the history into two exercises.
const bilateral = new Set(["Seated Row (Machine)"]);
const withoutSide = (note: string) =>
  note.replace(/\bper (?:side|leg)\b[.,;:]?[ \t]*/gi, "").trim();
const names = new Map(
  Object.entries({
    "High Bar Barbell Squat": "High-Bar Squat (Barbell)",
    "Seated Leg Curl (Machine)": "Seated Hamstring Curl",
    "Lat Pull Down": "Lat Pulldown",
    "Row (Barbell)": "Barbell Row",
    "Dumbbell Shoulder Press": "Overhead Press (Dumbbell)",
    "Biceps Curl (Dumbbell)": "Bicep Curl (Dumbbell)",
    "Triceps Extension (Cable)": "Tricep Extension (Cable)",
    "Overhead Triceps Extension (Cable)": "Overhead Tricep Extension (Cable)",
    "Pull-Up (Neutral Grip, Bodyweight)": pullUp,
    ...Object.fromEntries(assisted.map((name) => [name, pullUp])),
  }).map(([name, value]) => [normalized(name), value]),
);
for (const name of exercises) names.set(normalized(name), name);
const pounds = new Set(["lb", "lbs", "pound", "pounds"]);
const units = new Set([...pounds, "kg", "kgs"]);
// Preserve the established Python json.dumps string-array representation exactly.
export const boostcampDigest = (...parts: string[]) =>
  createHash("sha256")
    .update("[" + parts.map((p) => JSON.stringify(p)).join(", ") + "]")
    .digest("hex")
    .slice(0, 32);
export const durationSeconds = (value: unknown) =>
  typeof value === "number" && Number.isInteger(value) && value > 0
    ? value
    : null;
const reps = (v: unknown) => {
  const n = number(v);
  return n !== null && Number.isInteger(n) && n >= 0 ? n : null;
};
const zero = (v: unknown) => v === 0 || v === false;
const g = (n: number) => String(Number(n.toPrecision(6)));
function workSet(
  raw: JsonObject,
  exercise: string,
  eid: string,
  name: string,
  ordinal: number,
  exerciseNote: string,
): [SetEntry | null, string] {
  const flags = [raw.isWarmup, raw.is_warmup, raw.skipped, raw.completed];
  if (
    flags.some((f) => f != null && typeof f !== "boolean" && f !== 0 && f !== 1)
  )
    throw new Error("Invalid set flags");
  if (
    flags[0] ||
    flags[1] ||
    normalized(text(raw.set_type || raw.tag)) === "warmup"
  )
    return [null, "warmup"];
  if (flags[2] || zero(flags[3])) return [null, "skipped_or_incomplete_set"];
  if (
    unilateral.has(exercise) &&
    ["left", "right", "l", "r"].includes(normalized(text(raw.side)))
  )
    return [null, "separate_side_set"];
  const target = text(raw.target_type);
  let seconds = number(raw.archived_time);
  if (seconds !== null && seconds <= 0) seconds = null;
  let archivedReps = target !== "time" ? reps(raw.archived_reps) : null,
    archivedWeight = number(raw.archived_weight);
  if (
    archivedReps === 0 &&
    (archivedWeight === null || archivedWeight === 0) &&
    seconds === null &&
    !flags[3]
  ) {
    archivedReps = null;
    archivedWeight = null;
  }
  let count = archivedReps;
  if (
    target !== "time" &&
    count === null &&
    !raw.amountEmpty &&
    (flags[3] || zero(raw.amountEmpty))
  ) {
    const entered = reps(raw.amount);
    if (entered !== 0 || flags[3]) count = entered;
  }
  if (count === null && seconds === null && !flags[3])
    return [null, "no_confirmed_set_measurement"];
  const enteredWeight = raw.valueEmpty ? null : number(raw.value),
    enteredUnit = normalized(text(raw.weight_unit));
  let weight = archivedWeight,
    unit = normalized(text(raw.archived_weight_unit) || "lb");
  if (
    weight === null ||
    (!units.has(unit) && units.has(enteredUnit) && enteredWeight !== null)
  ) {
    weight = enteredWeight;
    unit = enteredUnit;
  }
  let rir = number(raw.archived_rir) ?? number(raw.rir);
  if (rir !== null && rir < 0) rir = null;
  const rpe = number(raw.archived_rpe),
    didAssist =
      assisted.some((v) => normalized(v) === normalized(name)) ||
      raw.assisted === true;
  const notes: string[] = [];
  let kg: number | null = null;
  if (weight !== null && units.has(unit))
    kg = Number((weight * (pounds.has(unit) ? 0.45359237 : 1)).toFixed(4));
  else if (weight !== null)
    notes.push(
      "Originalangabe " + g(weight) + " " + (unit || "unbekannte Einheit"),
    );
  if (exercise === pullUp) {
    if (didAssist || (kg !== null && kg < 0)) {
      notes.push(
        kg !== null
          ? "Assistiert (" + g(Math.abs(kg)) + " kg Unterstützung)"
          : "Assistiert",
      );
      kg = null;
    } else if (kg === null || kg === 0) {
      notes.push("Körpergewicht");
      kg = null;
    } else notes.push("Zusatzgewicht zum Körpergewicht");
  } else if (exercise === "Hanging Leg Raise" && (kg === null || kg === 0)) {
    notes.push("Körpergewicht");
    kg = null;
  } else if (normalized(exercise).includes("dumbbell"))
    notes.push("Gewicht je Kurzhantel");
  else if (exercise.includes("(Barbell)") || exercise === "Barbell Row")
    notes.push("Langhantel-Gesamtgewicht");
  else if (
    [
      "Machine",
      "Cable",
      "Curl",
      "Extension",
      "Calf Raise",
      "Pulldown",
      "Pallof",
    ].some((t) => exercise.includes(t))
  )
    notes.push("Gerätewert gemäß Boostcamp");
  if (unilateral.has(exercise)) notes.push("Wiederholungen je Seite");
  if (rir === null && rpe !== null && rpe > 0 && rpe <= 10)
    notes.push("RPE " + g(rpe));
  if (seconds !== null) notes.push("Dauer " + g(seconds) + " s");
  const written = [exerciseNote, text(raw.notes || raw.note)];
  notes.push(
    ...(bilateral.has(exercise) ? written.map(withoutSide) : written).filter(
      Boolean,
    ),
  );
  return [
    {
      exercise,
      exercise_id: eid,
      source_name: name,
      set_id: identity(raw.id, raw.set_id),
      number: ordinal,
      weight: kg,
      reps: count,
      rir,
      note: notes.join("\n"),
      seconds,
      exercise_order: null,
    },
    "",
  ];
}
function* records(value: unknown, depth = 0): Generator<JsonObject> {
  if (depth > 32) throw new Error("Superset nesting too deep");
  for (const item of rows(value)) {
    if (item.type === "Superset") yield* records(item.supersets, depth + 1);
    else yield item;
  }
}
function add(map: Map<string, Set<string>>, key: string, value: string) {
  if (!map.has(key)) map.set(key, new Set());
  map.get(key)!.add(value);
}
const dayAt = (date: Date) =>
  new Intl.DateTimeFormat("sv-SE", {
    timeZone: "Europe/Vienna",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).format(date);
const coord = (v: unknown) =>
  typeof v === "number" && Number.isInteger(v) && v >= 0 && v <= 500 ? v : null;
export function prepareWorkouts(
  history: JsonObject,
  cutoff: string,
  learnedRows: { providerId: string; name: string }[],
  report: Report = () => {},
  now = Date.now(),
): Workout[] {
  const options = new Map<string, Set<string>>(),
    learned = new Map<string, Set<string>>();
  for (const item of learnedRows) {
    add(options, normalized(item.name), item.name);
    if (item.providerId) add(learned, item.providerId, item.name);
  }
  // The slot is only used to detect ambiguous provider identities before import.
  const result: (Workout & { slot: string })[] = [];
  for (const [bucket, rawRows] of Object.entries(history)) {
    if (Date.parse(cutoff) - Date.parse(bucket) > 86400000) continue;
    for (const raw of rows(rawRows)) {
      // Despite the name, Boostcamp stores the start here. The end is this time
      // plus the recorded duration.
      let stamp = text(raw.finished_v2_at || raw.finished_at);
      if (
        !stamp ||
        raw.completed === false ||
        ["in_progress", "unfinished", "cancelled", "canceled"].includes(
          text(raw.status).toLowerCase(),
        )
      ) {
        report("workout_incomplete");
        continue;
      }
      if (!/[T ]/.test(stamp)) {
        report("invalid_completion_time");
        continue;
      }
      stamp = stamp.replace(" ", "T");
      if (!/(Z|[+-]\d\d:?\d\d)$/i.test(stamp)) stamp += "Z";
      const ms = Date.parse(stamp);
      if (!Number.isFinite(ms)) {
        report("invalid_completion_time");
        continue;
      }
      const start = new Date(ms),
        started = start.toISOString();
      if (dayAt(start) < cutoff) continue;
      if (ms > now) {
        report("future_completion_time");
        continue;
      }
      const title = text(raw.title),
        program = text(raw.name),
        sourceId = identity(
          raw.workout_log_id,
          raw.log_id,
          raw.id,
          raw.workout_id,
        );
      const position = [
        identity(raw.user_program_id, raw.program_id),
        identity(raw.week),
        identity(raw.day),
      ];
      const slot = position.every(Boolean) ? boostcampDigest(...position) : "";
      if (!sourceId && !slot) {
        report("workout_missing_stable_identity", { workout: title });
        continue;
      }
      let fullyMapped = true,
        exerciseOrder = 0;
      const sets: SetEntry[] = [],
        ordinals = new Map<string, number>();
      for (const ex of records(raw.records)) {
        exerciseOrder++;
        const name = text(ex.name),
          eid = identity(ex.exercise_id, ex.id),
          clean = name
            .replace(/,/g, " · ")
            .replace(/\s+/g, " ")
            .trim()
            .slice(0, 100);
        const equivalent = options.get(normalized(clean)) ?? new Set<string>(),
          byName = names.get(normalized(name)),
          known = learned.get(eid) ?? new Set<string>();
        let option =
          byName ?? (equivalent.size === 1 ? [...equivalent][0] : clean);
        if (known.size > 1 || (!known.size && !byName && equivalent.size > 1)) {
          fullyMapped = false;
          report("exercise_mapping_conflict", {
            workout: title,
            date: started,
            exercise: name,
          });
          continue;
        }
        if (known.size) option = [...known][0];
        if (!option) {
          fullyMapped = false;
          report("exercise_unmapped", {
            workout: title,
            date: started,
            exercise: name,
          });
          continue;
        }
        add(options, normalized(option), option);
        let sourcePosition = 0;
        for (const rawSet of rows(ex.sets)) {
          sourcePosition++;
          const ordinal = (ordinals.get(option) ?? 0) + 1;
          const [entry, reason] = workSet(
            rawSet,
            option,
            eid,
            name,
            ordinal,
            text(ex.notes || ex.note),
          );
          if (entry) {
            sets.push({ ...entry, exercise_order: exerciseOrder });
            ordinals.set(option, ordinal);
          } else {
            if (!["warmup", "skipped_or_incomplete_set"].includes(reason))
              fullyMapped = false;
            report(reason, {
              workout: title,
              date: started,
              exercise: option,
              number: sourcePosition,
            });
          }
        }
      }
      if (!sets.length) continue;
      const context = object(raw._program_log ?? raw),
        programId = identity(context.user_program_id, context.program_id),
        enrollmentId = identity(context.program_log_id);
      result.push({
        key: sourceId ? "id-" + boostcampDigest(sourceId) : "slot-" + slot,
        source_id: sourceId,
        slot,
        started,
        day: null,
        title,
        program,
        sets,
        fully_mapped: fullyMapped,
        duration_seconds: durationSeconds(raw.duration_seconds),
        program_context:
          programId || enrollmentId
            ? {
                programId: programId || null,
                enrollmentId: enrollmentId || null,
                week: coord(context.week),
                day: coord(context.day),
              }
            : null,
      });
    }
  }
  const keys = new Map<string, number>(),
    slots = new Map<string, number>();
  for (const w of result) {
    keys.set(w.key, (keys.get(w.key) ?? 0) + 1);
    if (w.slot) slots.set(w.slot, (slots.get(w.slot) ?? 0) + 1);
  }
  return result
    .filter((w) => {
      const safe =
        keys.get(w.key) === 1 && (!w.slot || slots.get(w.slot) === 1);
      if (!safe) report("workout_identity_collision", { workout: w.title });
      return safe;
    })
    .map(({ slot: _slot, ...workout }) => workout);
}
