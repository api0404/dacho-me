import { normalize } from "../dist/src/domains/training/model.js";
const plain = value => value?.map(part => part.plain_text ?? part.text?.content ?? "").join("") ?? "";
const vienna = new Intl.DateTimeFormat("sv-SE", { timeZone: "Europe/Vienna", dateStyle: "short" });

const field = (page, name) => {
  const item = page.properties[name];
  return (item?.select?.name ?? plain(item?.rich_text ?? item?.title)).trim();
};
const quantity = (page, name) => {
  const value = page.properties[name]?.number;
  return typeof value === "number" && Number.isFinite(value) ? value : null;
};
const timestamp = (value) => typeof value === "string" && Number.isFinite(Date.parse(value)) ? value : null;
function metadata(value) {
  try {
    const parsed = JSON.parse(value);
    if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) return parsed;
  } catch { /* Older entries may have no structured metadata. */ }
  return {};
}
const string = (value) => typeof value === "string" ? value.trim() : "";
export function logRow(page) {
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
  const modes = [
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

export function planRow(page) {
  return {
    id:page.id,name:field(page,"Übung"),alias:field(page,"Boostcamp-Name"),
    split:field(page,"Trainingstag"),weekday:field(page,"Wochentag"),position:quantity(page,"Reihenfolge"),
    sets:quantity(page,"Sätze"),repsMin:quantity(page,"Wdh min"),repsMax:quantity(page,"Wdh max"),
    rirMin:quantity(page,"RIR min"),rirMax:quantity(page,"RIR max"),muscle:field(page,"Primärgruppe"),
    perSide:page.properties["Je Seite"]?.checkbox===true,technique:page.properties.Technikfokus?.checkbox===true,
    note:field(page,"Notiz"),version:field(page,"Planversion"),active:page.properties.Aktiv?.checkbox===true,
  };
}
