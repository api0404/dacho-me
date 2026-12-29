import { calendarFor } from "../../shared/calendar.js";
import { accountTimezone } from "../../shared/account-calendar.js";
import { journalEvent } from "../journal/events.js";
import { randomUUID } from "node:crypto";
import type { PoolClient } from "pg";
import type { Mode } from "./model.js";
import { normalize } from "./names.js";
import type { Workout } from "./import-contract.js";

const modePatterns: [RegExp, Mode][] = [
  [/unterstütz|assist/i, "assisted"],
  [/zusatzgewicht zum körpergewicht/i, "weighted"],
  [/körpergewicht|bodyweight/i, "bodyweight"],
  [/langhantel|\bbarbell\b/i, "barbell"],
  [/kurzhantel|\bdumbbell\b/i, "dumbbell"],
  [/gerätewert|\bmachine\b|\bcable\b/i, "equipment"],
];

type StoredSet = {
  id: string;
  source_page_id: string;
  series: string;
  provider_id: string;
  provider_set_id: string;
  set_position: number | null;
  mode: Mode;
  per_side: boolean;
};

function reconcileSets(sets: Workout["sets"], stored: StoredSet[]) {
  const identities = sets.map((set) => {
    const mode =
      modePatterns.find(([pattern]) =>
        pattern.test(set.exercise + "\n" + set.note),
      )?.[1] ?? "logged";
    const perSide = /wiederholungen je seite|per (?:side|leg)/i.test(set.note);
    const group = JSON.stringify([set.exercise_id, mode, perSide]);
    return { set, mode, perSide, group };
  });
  const providerCounts = new Map<string, number>();
  const positionCounts = new Map<string, number>();
  for (const { group, set } of identities) {
    const provider = JSON.stringify([group, set.set_id]);
    const position = JSON.stringify([provider, set.number]);
    providerCounts.set(provider, (providerCounts.get(provider) ?? 0) + 1);
    positionCounts.set(position, (positionCounts.get(position) ?? 0) + 1);
  }

  // Resolve the entire payload against the original rows before moving any positions.
  const decisions = identities.map(({ set, mode, perSide, group }) => {
    const provider = JSON.stringify([group, set.set_id]);
    const duplicatePosition =
      positionCounts.get(JSON.stringify([provider, set.number]))! > 1;
    const variants = stored.filter(
      (row) =>
        row.provider_id === set.exercise_id &&
        row.mode === mode &&
        row.per_side === perSide,
    );
    const sameProvider = set.set_id
      ? variants.filter((row) => row.provider_set_id === set.set_id)
      : [];
    const samePosition = variants.filter(
      (row) => row.set_position === set.number,
    );
    const exact = samePosition.filter(
      (row) => row.provider_set_id === set.set_id,
    );
    const fallback = samePosition.filter(
      (row) => !row.provider_set_id || !set.set_id,
    );
    const candidates =
      sameProvider.length === 1 && providerCounts.get(provider) === 1
        ? sameProvider
        : exact.length
          ? exact
          : fallback;
    return {
      set,
      mode,
      perSide,
      variants,
      sameProvider,
      candidates,
      duplicatePosition,
    };
  });
  const claims = new Map<string, number>();
  for (const { candidates } of decisions) {
    for (const { id } of candidates) claims.set(id, (claims.get(id) ?? 0) + 1);
  }
  const claimed = new Set(
    decisions.flatMap(({ candidates, duplicatePosition }) =>
      !duplicatePosition &&
      candidates.length === 1 &&
      claims.get(candidates[0].id) === 1
        ? [candidates[0].id]
        : [],
    ),
  );
  return decisions.map(
    ({
      set,
      mode,
      perSide,
      variants,
      sameProvider,
      candidates,
      duplicatePosition,
    }) => {
      const match = candidates[0];
      const names = [normalize(set.exercise), normalize(set.source_name)];
      const calculated = JSON.stringify([
        names[0],
        set.exercise_id,
        mode,
        perSide,
      ]);
      const historicalSeries = new Set(variants.map((row) => row.series));
      const series =
        match?.series ??
        (historicalSeries.size === 1 ? variants[0].series : calculated);
      const ambiguous =
        duplicatePosition ||
        (match
          ? !claimed.has(match.id)
          : sameProvider.some((row) => !claimed.has(row.id)) ||
            (historicalSeries.size > 1 && !historicalSeries.has(series)));
      return { set, mode, perSide, names, match, series, ambiguous };
    },
  );
}

export async function saveWorkouts(
  client: PoolClient,
  user: string,
  workouts: Workout[],
) {
  const calendar = calendarFor(await accountTimezone(user, client));
  const createdSessionIds: string[] = [],
    changedSessionIds: string[] = [];
  let createdSets = 0,
    updatedSets = 0,
    unchangedSets = 0,
    ambiguousSets = 0,
    latestVerifiedSessionId: string | null = null,
    latest = "";
  // A second transaction can carry the same provider anchor even if the source ID changed.
  await client.query(
    "SELECT pg_advisory_xact_lock(hashtext('training.ingest'), hashtext($1))",
    [user],
  );
  for (const workout of workouts) {
    const proposed = "workout:" + (workout.source_id || workout.key);
    const {
      rows: [prior],
    } = await client.query<{ id: string }>(
      `
      SELECT id FROM training.sessions WHERE user_id=$1 AND (id=$2 OR provider_anchor=$3)
      ORDER BY (id=$2) DESC LIMIT 1
    `,
      [user, proposed, workout.key],
    );
    const id = prior?.id ?? proposed,
      started = new Date(workout.started);
    const {
      rows: [saved],
    } = await client.query<{ completed_at: Date | null }>(
      `
      INSERT INTO training.sessions AS previous (user_id,id,provider_anchor,day,started_at,completed_at,duration_seconds,split,title,program,program_context)
      VALUES ($1,$2,$3,$4,$5,$5::timestamptz+make_interval(secs=>$6::int),$6,$7,$8,$9,$10)
      ON CONFLICT (user_id,id) DO UPDATE SET started_at=excluded.started_at,
        completed_at=excluded.started_at+make_interval(secs=>coalesce(excluded.duration_seconds,previous.duration_seconds)),
        duration_seconds=coalesce(excluded.duration_seconds,previous.duration_seconds),
        split=coalesce(nullif(excluded.split,''),previous.split),title=excluded.title,program=excluded.program,
        program_context=coalesce(excluded.program_context,previous.program_context)
      RETURNING completed_at
    `,
      [
        user,
        id,
        workout.key,
        calendar.dayAt(started.getTime()),
        started,
        workout.duration_seconds,
        workout.day ?? "",
        workout.title,
        workout.program,
        workout.program_context ?? null,
      ],
    );
    // Without a recorded duration only the start is known.
    const finished = saved.completed_at ?? started;
    if (!prior) createdSessionIds.push(id);
    let modified = false,
      verified = workout.fully_mapped;
    const { rows: stored } = await client.query<StoredSet>(
      `
      SELECT s.id,s.source_page_id,s.series,s.provider_set_id,s.set_position,x.provider_id,x.mode,x.per_side
      FROM training.sets s JOIN training.exercise_variants x USING (user_id,series)
      WHERE s.user_id=$1 AND s.session_id=$2
    `,
      [user, id],
    );
    for (const {
      set,
      mode,
      perSide,
      names,
      match,
      series,
      ambiguous,
    } of reconcileSets(workout.sets, stored)) {
      if (ambiguous) {
        ambiguousSets++;
        verified = false;
        continue;
      }
      const setId = match?.id ?? randomUUID();
      await client.query(
        `
        INSERT INTO training.exercise_variants (user_id,series,provider_id,name,aliases,mode,per_side)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (user_id,series) DO NOTHING
      `,
        [user, series, set.exercise_id, set.exercise, names, mode, perSide],
      );
      const result = await client.query(
        `
        INSERT INTO training.sets AS prior (user_id,id,source_page_id,session_id,series,provider_set_id,signature,
          exercise_position,set_position,load,reps,rir,set_type,note)
        VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,'working',$13)
        ON CONFLICT (user_id,id) DO UPDATE SET provider_set_id=excluded.provider_set_id,signature=coalesce(prior.signature,excluded.signature),
          exercise_position=excluded.exercise_position,set_position=excluded.set_position,load=excluded.load,reps=excluded.reps,
          rir=excluded.rir,note=coalesce(nullif(prior.note,''),excluded.note)
        WHERE (prior.provider_set_id,prior.signature,prior.exercise_position,prior.set_position,prior.load,prior.reps,prior.rir,prior.note)
          IS DISTINCT FROM (excluded.provider_set_id,coalesce(prior.signature,excluded.signature),excluded.exercise_position,excluded.set_position,
            excluded.load,excluded.reps,excluded.rir,coalesce(nullif(prior.note,''),excluded.note))
        RETURNING (xmax=0) AS created
      `,
        [
          user,
          setId,
          match?.source_page_id ?? setId,
          id,
          series,
          set.set_id,
          JSON.stringify([set.weight, set.reps, set.rir, set.seconds]),
          set.exercise_order,
          set.number,
          set.weight,
          set.reps,
          set.rir,
          set.note,
        ],
      );
      if (!result.rowCount) unchangedSets++;
      else if (result.rows[0].created) {
        createdSets++;
        modified = true;
      } else {
        updatedSets++;
        modified = true;
      }
    }
    if (!prior && verified)
      await journalEvent(
        client,
        user,
        "workout",
        id,
        calendar.dayAt(started.getTime()),
        finished,
      );
    if (prior && modified) changedSessionIds.push(id);
    const stamp = finished.toISOString();
    if (verified && stamp > latest) {
      latest = stamp;
      latestVerifiedSessionId = id;
    }
  }
  return {
    workouts: workouts.length,
    createdSets,
    updatedSets,
    unchangedSets,
    ambiguousSets,
    createdSessionIds,
    changedSessionIds,
    latestVerifiedSessionId,
    latestWorkoutFinishedAt: latest || null,
  };
}
