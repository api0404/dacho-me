import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { shift } from "../../shared/calendar.js";
import {
  dateRange,
  dates,
  pageInput,
  pageOf,
  readHints,
  security,
  type RunTool,
} from "../integrations/tool-contract.js";
import { normalize, type sessionsFrom } from "./model.js";
import { epley } from "./strength.js";
import { trainingAnalytics } from "./service.js";

export type Session = ReturnType<typeof sessionsFrom>["sessions"][number];
type Exercise = Session["exercises"][number];
const exerciseId = z
  .string()
  .min(1)
  .max(1000)
  .describe(
    "Stable exercise series ID from exercise search; separates load modes and variants.",
  );
const sessionId = z.string().min(1).max(200);
const sessionOutput = z.looseObject({
  id: sessionId,
  day: z.string().nullable(),
  url: z.string(),
  source: z.literal("boostcamp_training_log"),
  title: z.string().nullable(),
  split: z.string().nullable(),
  startedAt: z.string().nullable(),
  completedAt: z.string().nullable(),
  durationSeconds: z.number().nullable(),
  exercises: z.array(
    z.looseObject({
      id: exerciseId,
      name: z.string(),
      mode: z.string(),
      loadUnit: z.string().nullable(),
      sets: z
        .array(
          z.looseObject({
            id: z.string(),
            order: z.number().nullable(),
            load: z.number().nullable(),
            reps: z.number().nullable(),
            rir: z.number().nullable(),
          }),
        )
        .optional(),
    }),
  ),
});
const loadedModes = new Set(["barbell", "dumbbell", "equipment", "weighted"]);
const loadUnits: Record<Exercise["mode"], string | null> = {
  dumbbell: "kg_per_dumbbell",
  barbell: "kg",
  equipment: "kg_equipment",
  weighted: "kg_added",
  assisted: "kg_assistance",
  bodyweight: null,
  logged: null,
};
const volumeMethod =
  "Sum of recorded supported external loads × reps, grouped by load convention. Dumbbell values are per dumbbell; per-side reps are not doubled. Body weight, assistance and unknown conventions are excluded. Excludes explicit warm-ups and includes sets with unknown classification.";

export function trainingVolume(sessions: Session[]) {
  const volumes: Record<string, number> = {};
  let includedSets = 0,
    excludedSets = 0;
  for (const session of sessions)
    for (const exercise of session.exercises)
      for (const set of exercise.sets) {
        if (set.setType === "warmup") continue;
        const unit = loadUnits[exercise.mode];
        if (
          unit &&
          loadedModes.has(exercise.mode) &&
          set.load !== null &&
          set.load >= 0 &&
          set.reps !== null &&
          set.reps > 0
        ) {
          volumes[unit] = (volumes[unit] ?? 0) + set.load * set.reps;
          includedSets++;
        } else excludedSets++;
      }
  return { volumes, includedSets, excludedSets, method: volumeMethod };
}

function sessionView(
  session: Session,
  includeSets: boolean,
  includePlan = false,
) {
  return {
    ...session,
    url: `https://app.dacho.me/training?session=${encodeURIComponent(session.id)}`,
    source: "boostcamp_training_log",
    exercises: session.exercises.map(({ target, sets, ...exercise }) => ({
      ...exercise,
      id: exercise.series,
      loadUnit: loadUnits[exercise.mode],
      setCount: sets.length,
      ...(includePlan && { planReference: target }),
      ...(includeSets && {
        sets: sets.map(({ pageId: _page, ...set }) => set),
      }),
    })),
  };
}

export async function trainingHistory(user: string, range?: { start: string; end: string }) {
  return trainingAnalytics(user, range);
}

function filterSessions(
  sessions: Session[],
  input: {
    start?: string;
    end?: string;
    split?: string;
    exerciseIds?: string[];
  },
) {
  if (input.start && input.end && input.start > input.end)
    throw new HttpError(400, "start must be on or before end.");
  return sessions.filter(
    (session) =>
      (!input.start || (session.day !== null && session.day >= input.start)) &&
      (!input.end || (session.day !== null && session.day <= input.end)) &&
      (!input.split ||
        normalize(session.split ?? "") === normalize(input.split)) &&
      (!input.exerciseIds?.length ||
        session.exercises.some((exercise) =>
          input.exerciseIds!.includes(exercise.series),
        )),
  );
}

function exercisesFrom(sessions: Session[]) {
  const exercises = new Map<
    string,
    { exercise: Exercise; count: number; latest: string | null }
  >();
  for (const session of sessions)
    for (const exercise of session.exercises) {
      const prior = exercises.get(exercise.series);
      if (prior) prior.count++;
      else
        exercises.set(exercise.series, {
          exercise,
          count: 1,
          latest: session.day,
        });
    }
  return [...exercises.values()].map(({ exercise, count, latest }) => ({
    id: exercise.series,
    name: exercise.name,
    aliases: exercise.aliases,
    mode: exercise.mode,
    loadUnit: loadUnits[exercise.mode],
    perSide: exercise.perSide,
    muscle: exercise.target?.muscle || null,
    sessions: count,
    lastSessionDay: latest,
  }));
}
function progressSets(exercise: Exercise) {
  return exercise.sets.map(({ pageId: _page, ...set }) => ({
    ...set,
    estimated1RM:
      set.setType !== "warmup" &&
      loadedModes.has(exercise.mode) &&
      set.load !== null &&
      set.load > 0 &&
      set.reps !== null &&
      Number.isInteger(set.reps) &&
      set.reps >= 1 &&
      set.reps <= 30
        ? epley(set.load, set.reps)
        : null,
  }));
}

export function registerTrainingTools(
  server: McpServer,
  user: string,
  run: RunTool,
) {
  const read = { annotations: readHints, _meta: security("training:read") };
  server.registerTool(
    "list_training_sessions",
    {
      ...read,
      description:
        "Page completed log sessions by date, split or exercise IDs. Set includeSets for all recorded sets per returned session.",
      inputSchema: {
        ...dateRange,
        ...pageInput,
        split: z.string().max(120).optional(),
        exerciseIds: z.array(exerciseId).max(30).optional(),
        includeSets: z.boolean().default(false),
      },
    },
    (input) =>
      run("training:read", async () => {
        const { sessions, omitted } = await trainingHistory(user);
        const page = pageOf(filterSessions(sessions, input), input);
        return {
          ...page,
          items: page.items.map((session) =>
            sessionView(session, input.includeSets),
          ),
          omittedRows: omitted,
          timezone: "Europe/Vienna",
        };
      }),
  );
  server.registerTool(
    "get_training_session",
    {
      ...read,
      description:
        "Read exact sessions, or the latest session optionally by split. Include preceding sessions of the same split and available plan references.",
      inputSchema: {
        ids: z.array(sessionId).max(10).default([]),
        split: z.string().max(120).optional(),
        comparePrevious: z.number().int().min(0).max(3).default(0),
        includePlan: z.boolean().default(false),
      },
      outputSchema: {
        sessions: z.array(
          sessionOutput.extend({ comparisons: z.array(sessionOutput) }),
        ),
        missingIds: z.array(sessionId),
        planError: z.string().nullable().optional(),
      },
    },
    (input) =>
      run("training:read", async () => {
        const { sessions } = await trainingHistory(user);
        const filtered = filterSessions(sessions, input);
        const selected = input.ids.length
          ? input.ids.flatMap(
              (id) => filtered.find((session) => session.id === id) ?? [],
            )
          : filtered.slice(0, 1);
        return {
          sessions: selected.map((session) => ({
            ...sessionView(session, true, input.includePlan),
            comparisons: sessions
              .slice(sessions.indexOf(session) + 1)
              .filter((previous) =>
                session.split
                  ? previous.split === session.split
                  : !previous.split &&
                    !!session.title &&
                    previous.title === session.title,
              )
              .slice(0, input.comparePrevious)
              .map((previous) =>
                sessionView(previous, true, input.includePlan),
              ),
          })),
          missingIds: input.ids.filter(
            (id) => !selected.some((session) => session.id === id),
          ),
        };
      }),
  );
  server.registerTool(
    "search_training_exercises",
    {
      ...read,
      description:
        "Find recorded exercise variants by literal name or alias. Use their distinct IDs for goals, sessions and progression.",
      inputSchema: {
        ...pageInput,
        query: z.string().max(120).optional(),
        ids: z.array(exerciseId).max(30).optional(),
      },
    },
    (input) =>
      run("training:read", async () => {
        const { sessions } = await trainingHistory(user);
        const words = normalize(input.query ?? "")
          .split(" ")
          .filter(Boolean);
        const matches = exercisesFrom(sessions).filter(
          (exercise) =>
            (!input.ids?.length || input.ids.includes(exercise.id)) &&
            words.every((word) =>
              [normalize(exercise.name), ...exercise.aliases].some((alias) =>
                alias.includes(word),
              ),
            ),
        );
        return pageOf(matches, input);
      }),
  );
  server.registerTool(
    "get_exercise_progress",
    {
      ...read,
      description:
        "Read recorded progress for multiple exercise IDs or all variants. Compare set positions, rep counts, load modes and RIR. Per-exercise session history is pageable.",
      inputSchema: {
        ...dateRange,
        ...pageInput,
        limit: pageInput.limit.default(100),
        ids: z.array(exerciseId).max(50).default([]),
        sessionLimit: z.number().int().min(1).max(40).default(6),
        sessionOffset: z.number().int().min(0).default(0),
      },
    },
    (input) =>
      run("training:read", async () => {
        const { sessions } = await trainingHistory(user);
        const filtered = filterSessions(sessions, input);
        const found = exercisesFrom(filtered).filter(
          (exercise) => !input.ids.length || input.ids.includes(exercise.id),
        );
        const page = pageOf(found, {
          ...input,
          limit: input.ids.length
            ? Math.max(input.limit, input.ids.length)
            : input.limit,
        });
        return {
          ...page,
          missingIds: input.ids.filter(
            (id) => !found.some((exercise) => exercise.id === id),
          ),
          formula:
            "Epley: load × (1 + reps/30), with one rep equal to load. Applied to supported external loads and integer reps 1–30.",
          items: page.items.map((exercise) => {
            const history = filtered.flatMap((session) => {
              const match = session.exercises.find(
                (item) => item.series === exercise.id,
              );
              return match
                ? [
                    {
                      sessionId: session.id,
                      day: session.day,
                      sets: progressSets(match),
                    },
                  ]
                : [];
            });
            const ranked = history
              .flatMap((session) =>
                session.sets.flatMap((set) =>
                  set.estimated1RM === null
                    ? []
                    : [
                        {
                          sessionId: session.sessionId,
                          day: session.day,
                          ...set,
                        },
                      ],
                ),
              )
              .sort((a, b) => b.estimated1RM! - a.estimated1RM!);
            const bestRepsByLoad = new Map<
              number | null,
              (typeof history)[number]["sets"][number] & {
                sessionId: string;
                day: string | null;
              }
            >();
            for (const session of history)
              for (const set of session.sets) {
                if (
                  set.setType === "warmup" ||
                  set.reps === null ||
                  set.reps <= 0
                )
                  continue;
                const best = bestRepsByLoad.get(set.load);
                if (!best || set.reps > best.reps!)
                  bestRepsByLoad.set(set.load, {
                    ...set,
                    sessionId: session.sessionId,
                    day: session.day,
                  });
              }
            const repRecords = [...bestRepsByLoad.values()].sort(
              (a, b) => b.reps! - a.reps!,
            );
            return {
              ...exercise,
              bestEstimated1RM: ranked[0] ?? null,
              bestRepsByRecordedLoad: repRecords.slice(0, 10),
              repRecordLoadCount: repRecords.length,
              history: pageOf(history, {
                offset: input.sessionOffset,
                limit: input.sessionLimit,
              }),
            };
          }),
        };
      }),
  );
  server.registerTool(
    "get_training_program",
    {
      ...read,
      description:
        "Read the current training plan, day frequency, set and rep targets, and primary muscle allocations. Reports version labels present in the current plan.",
      inputSchema: {},
    },
    () =>
      run("training:read", async () => {
        const { program } = await trainingAnalytics(user);

        const setsByPrimaryMuscle: Record<string, number> = Object.create(null);
        let unallocatedSlots = 0;
        for (const slot of program.days.flatMap((day) => day.slots)) {
          if (!slot.muscle || slot.sets === null) unallocatedSlots++;
          else
            setsByPrimaryMuscle[slot.muscle] =
              (setsByPrimaryMuscle[slot.muscle] ?? 0) + slot.sets;
        }
        return {
          ...program,
          plannedDays: program.days.length,
          setsByPrimaryMuscle,
          unallocatedSlots,
          historicalVersionsAvailable: program.source === "boostcamp" && program.versionCount > 1,
        };
      }),
  );
  server.registerTool(
    "get_training_overview",
    {
      ...read,
      description:
        "Summarize logged sessions, duration coverage, set counts and external-load volume. Include the current plan and next scheduled weekday when known.",
      inputSchema: dateRange,
    },
    (input) =>
      run("training:read", async () => {
        const window = dates(input, 7);
        const { sessions, program } = await trainingHistory(user);
        const selected = filterSessions(sessions, window);
        const weekdays = [
          "sonntag",
          "montag",
          "dienstag",
          "mittwoch",
          "donnerstag",
          "freitag",
          "samstag",
        ];
        const next =
          Array.from({ length: 7 }, (_, index) =>
            shift(window.end, index + 1),
          ).flatMap((day) =>
            program.days
              .filter(
                (plan) =>
                  normalize(plan.weekday) ===
                  weekdays[new Date(day + "T12:00Z").getUTCDay()],
              )
              .map((plan) => ({ day, split: plan.name })),
          )[0] ?? null;
        const durations = selected.flatMap((session) =>
          session.durationSeconds === null ? [] : [session.durationSeconds],
        );
        return {
          ...window,
          sessions: selected.length,
          sets: selected.reduce((sum, session) => sum + session.count, 0),
          durationSeconds: durations.length
            ? durations.reduce((sum, duration) => sum + duration, 0)
            : null,
          sessionsWithDuration: durations.length,
          volume: trainingVolume(selected),
          plannedDays: program.days.map(({ name, weekday, sets }) => ({
            name,
            weekday,
            sets,
          })),
          nextPlanned: next,
        };
      }),
  );
}
