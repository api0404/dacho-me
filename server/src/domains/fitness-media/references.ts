import { trainingAnalytics } from "../training/service.js";
import { readBodyRows } from "../weight/body.js";
import { readWeights } from "../weight/body.js";
import { HttpError } from "../../shared/errors.js";

type Session = Awaited<
  ReturnType<typeof trainingAnalytics>
>["sessions"][number];
type Exercise = Session["exercises"][number];
type SetEntry = Exercise["sets"][number];
export type MediaLinks = {
  exerciseId: string | null;
  sessionId: string | null;
  setPageId: string | null;
  setId: string | null;
  setIdentity: string | null;
  bodyId: string | null;
};
export const sessionRef = (session: Session) =>
  session.mediaSessionId
    ? "source:" + session.mediaSessionId
    : "session:" + session.id;
export const exerciseRef = (exercise: Exercise) =>
  exercise.mediaExerciseId
    ? "source:" + exercise.mediaExerciseId
    : "page:" + exercise.sets[0].pageId;

async function optional<T>(read: () => Promise<T>) {
  try {
    return await read();
  } catch {
    return null;
  }
}

export async function trainingReferences(user: string) {
  const analytics = await optional(() => trainingAnalytics(user));
  const sessions = analytics?.sessions ?? [];
  const sets = new Map<
    string,
    { session: Session; exercise: Exercise; set: SetEntry } | null
  >();
  const exercises = new Map<
    string,
    { session: Session; exercise: Exercise }[]
  >();
  const workouts = new Map<string, Session[]>();
  for (const session of sessions) {
    const key = sessionRef(session);
    workouts.set(key, [...(workouts.get(key) ?? []), session]);
    for (const exercise of session.exercises) {
      const keys = exercise.mediaExerciseId
        ? [exerciseRef(exercise)]
        : exercise.sets.map((set) => "page:" + set.pageId);
      for (const key of keys) {
        const entries = exercises.get(key) ?? [];
        entries.push({ session, exercise });
        exercises.set(key, entries);
      }
      for (const set of exercise.sets)
        sets.set(
          set.pageId,
          sets.has(set.pageId) ? null : { session, exercise, set },
        );
    }
  }
  return { sets, exercises, workouts };
}

export async function trainingTargets(
  user: string,
  sessionId: string | undefined,
  limit: number,
  offset: number,
) {
  const { sessions } = await trainingAnalytics(user);
  const selected = sessionId
    ? sessions.filter(
        (session) =>
          session.id === sessionId || sessionRef(session) === sessionId,
      )
    : sessions;
  const items = selected.slice(offset, offset + limit).map((session) => ({
    sessionId: sessionRef(session),
    workoutId: session.id,
    day: session.day,
    title: session.split || session.title,
    exercises: session.exercises.map((exercise) => ({
      exerciseId: exerciseRef(exercise),
      name: exercise.name,
      mode: exercise.mode,
      perSide: exercise.perSide,
      sets: exercise.sets.map((set) => ({
        setPageId: set.pageId,
        order: set.order,
        load: set.load,
        reps: set.reps,
        rir: set.rir,
      })),
    })),
  }));
  return {
    items,
    nextOffset:
      offset + items.length < selected.length ? offset + items.length : null,
  };
}

export async function photoReferences(
  user: string,
  linked: boolean,
  start?: string,
  end?: string,
) {
  const [body, weight] = await Promise.all([
    linked ? optional(() => readBodyRows(user)) : null,
    optional(() => readWeights(user, start, end)),
  ]);
  const weights = new Map(
    // A photo shows the weight of its day, not the note kept with it.
    weight?.measurements.map(({ notes: _notes, ...row }) => [row.day, row]) ??
      [],
  );
  return {
    measurements: new Map(body?.rows.map((row) => [row.id, row]) ?? []),
    weights,
  };
}

export async function checkedLinks(
  user: string,
  links: MediaLinks,
  kind: "body" | "training",
) {
  if (kind === "body") {
    if (
      links.bodyId &&
      !(await optional(() => readBodyRows(user)))?.rows.some(
        (row) => row.id === links.bodyId,
      )
    )
      throw new HttpError(
        422,
        "Choose an available body measurement from your account.",
      );
    return links;
  }
  if (!links.setPageId && !links.sessionId && !links.exerciseId) return links;
  const refs = await trainingReferences(user);
  if (links.setPageId) {
    const match = refs.sets.get(links.setPageId);
    if (
      !match ||
      (links.sessionId && links.sessionId !== sessionRef(match.session)) ||
      (links.exerciseId &&
        !refs.exercises
          .get(links.exerciseId)
          ?.some(
            (entry) =>
              entry.session === match.session &&
              entry.exercise === match.exercise,
          ))
    ) {
      throw new HttpError(
        422,
        "Choose an available set from the selected workout and exercise.",
      );
    }
    return {
      ...links,
      setId: match.set.id,
      setIdentity: match.set.mediaIdentity,
      sessionId: sessionRef(match.session),
      exerciseId: exerciseRef(match.exercise),
    };
  }
  const session = links.sessionId
    ? refs.workouts.get(links.sessionId)
    : undefined;
  if (links.sessionId && session?.length !== 1)
    throw new HttpError(
      422,
      "Choose an available workout session from your account.",
    );
  if (
    links.exerciseId &&
    !refs.exercises
      .get(links.exerciseId)
      ?.some((entry) => !session || entry.session === session[0])
  )
    throw new HttpError(422, "Choose an available exercise from your account.");
  return links;
}

export function resolveTrainingSet(
  links: Pick<MediaLinks, "setPageId" | "setId" | "setIdentity">,
  refs: Awaited<ReturnType<typeof trainingReferences>>,
) {
  const match = links.setPageId ? refs.sets.get(links.setPageId) : null;
  if (!match || match.set.id !== links.setId) return null;
  const { mediaIdentity } = match.set;
  if (mediaIdentity === links.setIdentity) return match;

  // A late set can reuse a previously unique provider ID. Boostcamp then adds
  // a signature to the derived identity, while the original set and page IDs stay stable.
  const current = JSON.parse(mediaIdentity) as unknown[];
  return current.length === 4 &&
    JSON.stringify(current.slice(0, 3)) === links.setIdentity
    ? match
    : null;
}

export function describeTraining(
  links: MediaLinks,
  refs: Awaited<ReturnType<typeof trainingReferences>>,
) {
  const match = resolveTrainingSet(links, refs);
  const set = match?.set;
  const workouts = links.sessionId
    ? refs.workouts.get(links.sessionId)
    : undefined;
  const session = match
    ? match.session
    : workouts?.length === 1
      ? workouts[0]
      : null;
  const related = links.exerciseId
    ? refs.exercises
        .get(links.exerciseId)
        ?.filter((item) => !session || session === item.session)
    : undefined;
  const exercise = match ? match.exercise : related?.[0]?.exercise;
  return {
    session: session && {
      id: session.id,
      day: session.day,
      title: session.split || session.title,
      startedAt: session.startedAt,
    },
    exercise: exercise
      ? {
          name: exercise.name,
          series: exercise.series,
          mode: exercise.mode,
          perSide: exercise.perSide,
        }
      : null,
    set: set
      ? {
          id: set.id,
          pageId: set.pageId,
          order: set.order,
          load: set.load,
          reps: set.reps,
          rir: set.rir,
        }
      : null,
    unresolved: Boolean(
      (links.setPageId && !set) ||
      (links.sessionId && !session) ||
      (links.exerciseId && !exercise),
    ),
  };
}
