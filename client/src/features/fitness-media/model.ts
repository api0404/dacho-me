import { formatDay } from "../nutrition/types";
import { dayNumber, kgText } from "../weight/model";
import {
  dateLabel,
  loadType,
  number,
  sessionLabel,
  type Exercise,
  type Session,
  type SetEntry,
} from "../training/model";

export type Area = "body" | "training";
export type Category = "photo" | "recording" | "analysis";
export const perspectives = ["front", "side", "back", "other"] as const;
export type Perspective = (typeof perspectives)[number];
export type Links = {
  exerciseId: string;
  sessionId: string;
  setPageId: string;
};
export const emptyLinks: Links = {
  exerciseId: "",
  sessionId: "",
  setPageId: "",
};
export interface Item {
  id: string;
  fileId: string;
  category: Category;
  day: string;
  time: string | null;
  perspective: Perspective | null;
  notes: string;
  allowSharing: boolean;
  exerciseId: string | null;
  sessionId: string | null;
  setPageId: string | null;
  bodyId: string | null;
  parentId: string | null;
  name: string;
  mime: string;
  visibility: string;
  status: string;
  weight: { kg: number } | null;
  measurement: {
    id: string;
    day: string;
    values: { field: string; value: number }[];
  } | null;
  training: {
    session: { id: string; day: string | null; title: string | null } | null;
    exercise: Pick<Exercise, "name" | "series" | "mode" | "perSide"> | null;
    set: Pick<SetEntry, "load" | "reps" | "rir"> | null;
    unresolved: boolean;
  } | null;
  mediaUrl: string;
  downloadUrl: string;
  posterUrl: string | null;
  attachmentCount: number;
}
export interface Page {
  items: Item[];
  nextOffset: number | null;
}
export interface Option {
  id: string;
  label: string;
}
export interface Context extends Links {
  label?: string;
}

export const perspectiveName = (value: Perspective) =>
  value[0].toUpperCase() + value.slice(1);
export const itemTitle = (item: Item) =>
  item.training?.exercise?.name ||
  item.training?.session?.title ||
  (item.perspective && item.category === "photo"
    ? perspectiveName(item.perspective)
    : item.name);
export const captureLabel = (item: Item) =>
  formatDay(item.day) + (item.time ? ` · ${item.time}` : "");
export const sessionRef = (session: Session) =>
  session.mediaSessionId
    ? "source:" + session.mediaSessionId
    : "session:" + session.id;
export const exerciseRef = (exercise: Exercise) =>
  exercise.mediaExerciseId
    ? "source:" + exercise.mediaExerciseId
    : exercise.sets[0]?.pageId
      ? "page:" + exercise.sets[0].pageId
      : "";
export const sessionOptions = (sessions: Session[]) =>
  sessions.map((session) => ({
    id: sessionRef(session),
    label: `${dateLabel(session.day)} · ${sessionLabel(session)}`,
  }));
export function exerciseOptions(sessions: Session[]) {
  const unique = new Map<string, Option>();
  const series = new Set<string>();
  for (const session of sessions)
    for (const exercise of session.exercises) {
      const id = exerciseRef(exercise);
      if (
        !id ||
        unique.has(id) ||
        (!exercise.mediaExerciseId && series.has(exercise.series))
      )
        continue;
      unique.set(id, {
        id,
        label: `${exercise.name} · ${loadType(exercise.mode)}${exercise.perSide ? " / side" : ""}`,
      });
      series.add(exercise.series);
    }
  return [...unique.values()].sort((a, b) => a.label.localeCompare(b.label));
}
export function trainingLabel(item: Item) {
  const data = item.training;
  const set = data?.set;
  if (!data) return "";
  return [
    data.session?.day ? dateLabel(data.session.day) : null,
    set?.load == null ? null : `${number(set.load)} kg`,
    set?.reps == null
      ? null
      : `${number(set.reps)} reps${data.exercise?.perSide ? " / side" : ""}`,
    set?.rir == null ? null : `${number(set.rir)} RIR`,
  ]
    .filter(Boolean)
    .join(" · ");
}
export function comparePhotos(items: [Item, Item]) {
  const [before, after] = [...items].sort(
    (a, b) =>
      a.day.localeCompare(b.day) || (a.time ?? "").localeCompare(b.time ?? ""),
  );
  const days = dayNumber(after.day) - dayNumber(before.day);
  const elapsedMinutes =
    days === 0 && before.time && after.time
      ? (Date.parse(`${after.day}T${after.time}:00Z`) -
          Date.parse(`${before.day}T${before.time}:00Z`)) /
        60_000
      : null;
  const duration =
    elapsedMinutes === null
      ? `${days} ${days === 1 ? "day" : "days"}`
      : [
          elapsedMinutes >= 60
            ? `${number(Math.floor(elapsedMinutes / 60))} h`
            : "",
          elapsedMinutes < 60 || elapsedMinutes % 60
            ? `${number(elapsedMinutes % 60)} min`
            : "",
        ]
          .filter(Boolean)
          .join(" ");
  const kg =
    before.weight && after.weight ? after.weight.kg - before.weight.kg : null;
  return {
    before,
    after,
    duration,
    difference: kg === null ? null : `${kg > 0 ? "+" : ""}${kgText(kg)} kg`,
  };
}
