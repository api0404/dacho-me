import { createHash } from "node:crypto";
import type { PoolClient } from "pg";
import { normalize, type Mode } from "./model.js";
import type { Workout } from "../boostcamp/worker.js";

const day = new Intl.DateTimeFormat("sv-SE", { timeZone:"Europe/Vienna", year:"numeric", month:"2-digit", day:"2-digit" });
const modePatterns: [RegExp, Mode][] = [
  [/unterstütz|assist/i,"assisted"], [/zusatzgewicht zum körpergewicht/i,"weighted"], [/körpergewicht|bodyweight/i,"bodyweight"],
  [/langhantel|\bbarbell\b/i,"barbell"], [/kurzhantel|\bdumbbell\b/i,"dumbbell"], [/gerätewert|\bmachine\b|\bcable\b/i,"equipment"],
];

export async function saveWorkouts(client: PoolClient, user: string, workouts: Workout[]) {
  const createdSessionIds: string[] = [], changedSessionIds: string[] = [];
  let createdSets=0, updatedSets=0, unchangedSets=0, ambiguousSets=0, latestVerifiedSessionId: string|null=null, latest="";
  for (const workout of workouts) {
    const proposed="workout:"+(workout.source_id||workout.key);
    const { rows:[prior] } = await client.query<{ id:string }>(`
      SELECT id FROM training.sessions WHERE user_id=$1 AND (id=$2 OR provider_anchor=$3)
      ORDER BY (id=$2) DESC LIMIT 1
    `,[user,proposed,workout.key]);
    const id=prior?.id??proposed, completed=new Date(workout.completed);
    await client.query(`
      INSERT INTO training.sessions AS previous (user_id,id,provider_anchor,day,started_at,completed_at,duration_seconds,split,title,program)
      VALUES ($1,$2,$3,$4,$5,$5,$6,$7,$8,$9)
      ON CONFLICT (user_id,id) DO UPDATE SET completed_at=excluded.completed_at,
        duration_seconds=coalesce(excluded.duration_seconds,previous.duration_seconds),
        split=coalesce(nullif(excluded.split,''),previous.split),title=excluded.title,program=excluded.program
    `,[user,id,workout.key,day.format(completed),completed,workout.duration_seconds,workout.day??"",workout.title,workout.program]);
    if (!prior) createdSessionIds.push(id);
    let modified=false;
    const providerCounts = new Map<string, number>();
    for (const set of workout.sets) {
      const key = JSON.stringify([set.exercise_id,set.set_id]);
      providerCounts.set(key,(providerCounts.get(key) ?? 0) + 1);
    }
    for (const set of workout.sets) {
      const mode=modePatterns.find(([pattern])=>pattern.test(set.exercise+"\n"+set.note))?.[1]??"logged";
      const perSide=/wiederholungen je seite|per (?:side|leg)/i.test(set.note);
      const names=[normalize(set.exercise),normalize(set.source_name)];
      const calculatedSeries=JSON.stringify([names[0],set.exercise_id,mode,perSide]);
      const unambiguousProviderId = !!set.set_id && providerCounts.get(JSON.stringify([set.exercise_id,set.set_id])) === 1;
      const { rows:matches }=await client.query<{ id:string; source_page_id:string; series:string; rank:number }>(`
        SELECT s.id,s.source_page_id,s.series,
          CASE
            WHEN s.set_position=$7 AND s.provider_set_id=$6 THEN 1
            WHEN s.set_position=$7 THEN 2
            ELSE 3
          END AS rank
        FROM training.sets s JOIN training.exercise_variants x USING (user_id,series)
        WHERE s.user_id=$1 AND s.session_id=$2 AND x.provider_id=$3 AND x.mode=$4 AND x.per_side=$5
          AND (s.set_position=$7 AND (s.provider_set_id=$6 OR s.provider_set_id='' OR $6='')
            OR ($8::boolean AND s.provider_set_id=$6))
        ORDER BY rank,s.id LIMIT 2
      `,[user,id,set.exercise_id,mode,perSide,set.set_id,set.number,unambiguousProviderId]);
      const [best, alternative] = matches;
      if (best && alternative?.rank === best.rank) {
        ambiguousSets++;
        continue;
      }
      const match = best;
      const series=match?.series??calculatedSeries;
      const newId=createHash("sha256").update(JSON.stringify([id,series,set.set_id,set.number])).digest("base64url");
      const setId=match?.id??newId;
      await client.query(`
        INSERT INTO training.exercise_variants (user_id,series,provider_id,name,aliases,mode,per_side)
        VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT (user_id,series) DO NOTHING
      `,[user,series,set.exercise_id,set.exercise,names,mode,perSide]);
      const result=await client.query(`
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
      `,[user,setId,match?.source_page_id??setId,id,series,set.set_id,
        JSON.stringify([set.weight,set.reps,set.rir,set.seconds]),set.exercise_order,set.number,set.weight,set.reps,set.rir,set.note]);
      if (!result.rowCount) unchangedSets++;
      else if (result.rows[0].created) { createdSets++; modified=true; }
      else { updatedSets++; modified=true; }
    }
    if (prior&&modified) changedSessionIds.push(id);
    const stamp=completed.toISOString();
    if (workout.fully_mapped&&stamp>latest) { latest=stamp; latestVerifiedSessionId=id; }
  }
  return { workouts:workouts.length,createdSets,updatedSets,unchangedSets,ambiguousSets,createdSessionIds,changedSessionIds,latestVerifiedSessionId,
    latestWorkoutFinishedAt:latest||null };
}
