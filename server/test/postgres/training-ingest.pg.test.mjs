import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { disposablePostgres } from "../../scripts/fixtures/disposable-postgres.mjs";
import { seedAccount } from "./accounts.mjs";

let fixture, saveWorkouts, inTransaction, postgresPool;
before(async () => {
  fixture = await disposablePostgres();
  ({ saveWorkouts } = await import("../../dist/src/domains/training/ingest.js"));
  ({ inTransaction, postgresPool } = await import("../../dist/src/shared/postgres.js"));
});
after(() => fixture?.close());

const started = "2026-01-03T11:00:00Z";
const series = '["historical press","exercise-1","dumbbell",false]';
const providerSet = (number, setId, weight = 20) => ({
  exercise: "Renamed Dumbbell Press", exercise_id: "exercise-1", source_name: "Dumbbell Press",
  set_id: setId, number, weight, reps: 6, rir: 2, note: "", seconds: null, exercise_order: 1,
});
const workout = sets => ({
  key: "shared-anchor", source_id: "provider-workout", started, day: "Upper", title: "Test session",
  program: "Fixture", fully_mapped: true, duration_seconds: 600, sets,
});
const ingest = (user, payload) => inTransaction(postgresPool(), client => saveWorkouts(client, user, [payload]));

test("Boostcamp program versions preserve the complete plan and survive a failed update", async () => {
  const { saveProgram } = await import("../../dist/src/domains/training/boostcamp-program.js");
  const { trainingAnalytics } = await import("../../dist/src/domains/training/service.js");
  const { inSavepoint } = await import("../../dist/src/shared/postgres.js");
  const user = "program-owner";
  await seedAccount(fixture.pool, user, { boostcamp: true });

  const set = { target: 0, targetMin: 6, targetMax: 8, targetType: "reps_range",
    targetUnit: "minutes", intensity: [8, 9], intensityUnit: "RPE_range", source: "", from: "" };
  const exercise = { id: "press", key: "", name: "Press", type: "", muscles: [],
    note: "", alternatives: [], sets: [set] };
  const workouts = [0, 1].map(week => ({
    id: `week:${week}:day:0`, week, day: 0, name: "Upper", exercises: [exercise],
  }));
  const plan = { programId: "first", enrollmentId: "enrolled", week: 0, day: 0,
    snapshot: { title: "Test plan", variation: "", variationIndex: 0, workouts } };
  const save = value => inTransaction(postgresPool(), client => saveProgram(client, user, value));

  assert.equal((await save(plan)).version, "v1.0");
  assert.equal((await save({ ...plan, week: 1 })).changed, false);
  const { program } = await trainingAnalytics(user);
  assert.equal(program.versionCount, 1);
  assert.equal(program.weeks, 2);
  assert.equal(program.currentWeek, 2);
  assert.deepEqual(program.days[0].slots[0].reps, [6, 8]);
  assert.deepEqual(program.days[0].slots[0].rir, [1, 2]);

  const changed = { ...plan, snapshot: { ...plan.snapshot, title: "Updated plan" } };
  await inTransaction(postgresPool(), async client => {
    await assert.rejects(inSavepoint(async () => {
      await saveProgram(client, user, changed);
      await client.query("SELECT 1/0");
    }));
  });
  assert.equal((await trainingAnalytics(user)).program.version, "v1.0");
  assert.equal((await save(changed)).version, "v1.1");
  assert.equal((await save({ ...changed, programId: "second" })).version, "v2.0");
  const { rows } = await fixture.pool.query(`
    SELECT major, minor, jsonb_array_length(snapshot->'workouts') AS workouts
    FROM training.boostcamp_program_versions WHERE user_id=$1 ORDER BY major, minor
  `, [user]);
  assert.deepEqual(rows.map(row => [row.major, row.minor, row.workouts]),
    [[1, 0, 2], [1, 1, 2], [2, 0, 2]]);
});

async function historical(user, sets) {
  const { pool } = fixture;
  await seedAccount(pool, user, { files: true, boostcamp: true });
  await pool.query(`
    INSERT INTO training.sessions (user_id,id,provider_anchor,day,completed_at) VALUES ($1,'legacy-session','shared-anchor','2026-01-03',$2)
  `, [user, started]);
  await pool.query(`
    INSERT INTO training.exercise_variants (user_id,series,provider_id,name,aliases,mode)
    VALUES ($1,$2,'exercise-1','Historical Press',ARRAY['historical press'],'dumbbell')
  `, [user, series]);
  for (const [id, position, provider] of sets) {
    await pool.query(`
      INSERT INTO training.sets (user_id,id,source_page_id,session_id,series,provider_set_id,signature,
        exercise_position,set_position,load,reps,rir,set_type)
      VALUES ($1,$2,$3,'legacy-session',$4,$5,'[20,6,2,null]',1,$6,20,6,2,'working')
    `, [user, id, "page-" + id, series, provider, position]);
  }
  const first = sets[0];
  const repeated = sets.filter(set => set[2] === first[2]).length > 1;
  const identity = ["shared-anchor", "exercise-1", first[2], ...(repeated ? [[20, 6, 2, null]] : [])];
  await recording(user, first[0], "page-" + first[0], JSON.stringify(identity));
}

async function recording(user, setId, pageId, identity) {
  const { pool } = fixture;
  await pool.query(`
    INSERT INTO library.files (id,user_id,stored_name,original_name,mime,size,created_at,visibility)
    VALUES ($2,$1,$2,'test.mp4','video/mp4',8,now(),'private')
  `, [user, "file-" + user]);
  await pool.query(`
    INSERT INTO library.fitness_media (id,user_id,file_id,category,day,session_id,set_page_id,set_id,set_identity,created_at,updated_at)
    VALUES ($2,$1,$3,'recording','2026-01-03','source:shared-anchor',$4,$5,$6,now(),now())
  `, [user, "media-" + user, "file-" + user, pageId, setId, identity]);
}

async function setsFor(user) {
  return (await fixture.pool.query(`
    SELECT id,source_page_id,session_id,series,provider_set_id,set_position,load,rir
    FROM training.sets WHERE user_id=$1 ORDER BY set_position,id
  `, [user])).rows;
}

test("R1 reimports migrated sets, including duplicate provider IDs and renamed exercise, with their recording intact", async () => {
  const user = "historical-owner";
  await historical(user, [["original-a", 1, "duplicate"], ["original-b", 2, "duplicate"]]);
  const prior = await setsFor(user);
  const payload = workout([providerSet(1, "duplicate"), providerSet(2, "duplicate")]);
  for (let attempt = 0; attempt < 2; attempt++) {
    const result = await ingest(user, payload);
    assert.deepEqual([result.createdSets, result.updatedSets, result.unchangedSets, result.ambiguousSets], [0, 0, 2, 0]);
    assert.deepEqual(result.createdSessionIds, []);
    assert.equal(result.latestVerifiedSessionId, "legacy-session");
  }
  assert.deepEqual(await setsFor(user), prior);
  const { attachmentCounts, listMedia } = await import("../../dist/src/domains/fitness-media/service.js");
  const originalIdentity = '["shared-anchor","exercise-1","duplicate",[20,6,2,null]]';
  assert.deepEqual((await attachmentCounts(user)).sets, [{ pageId: "page-original-a", setId: "original-a", identity: originalIdentity, count: 1 }]);

  const late = workout([{ ...providerSet(1, "duplicate", 20.25), rir: 0 }, providerSet(2, "duplicate"), providerSet(3, "duplicate", 21)]);
  const result = await ingest(user, late);
  assert.deepEqual([result.createdSets, result.updatedSets, result.unchangedSets, result.ambiguousSets], [1, 1, 1, 0]);
  const rows = await setsFor(user);
  assert.deepEqual(rows.slice(0, 2), [{ ...prior[0], load: 20.25, rir: 0 }, prior[1]]);
  assert.equal(rows[2].series, series);
  assert.equal(rows[2].load, 21);
  const { trainingAnalytics } = await import("../../dist/src/domains/training/service.js");
  const { sessions: [session] } = await trainingAnalytics(user);
  assert.equal(session.exercises.length, 1);
  assert.deepEqual(session.exercises[0].sets.map(set => [set.order, set.load, set.rir]), [[1, 20.25, 0], [2, 20, 2], [3, 21, 2]]);
  const { items: [video] } = await listMedia(user, "training", { limit: 1, offset: 0 });
  assert.equal(video.training.unresolved, false);
  assert.deepEqual(video.training.set, { id: "original-a", pageId: "page-original-a", order: 1, load: 20.25, reps: 6, rir: 0 });
  assert.equal((await ingest(user, late)).unchangedSets, 3);
  assert.deepEqual(await setsFor(user), rows);
});

test("R1 reorders unique provider sets, holds ambiguous claims, and serializes overlapping syncs per tenant", async () => {
  const ambiguous = "ambiguous-owner";
  const separate = "separate-owner";
  await historical(ambiguous, [["original-a", 1, "repeat"], ["original-b", 3, "repeat"]]);
  await historical(separate, [["original-a", 1, "first"], ["original-b", 3, "second"]]);
  const prior = await setsFor(ambiguous);
  const [unresolved, moved] = await Promise.all([
    ingest(ambiguous, workout([providerSet(1, "repeat"), providerSet(2, "repeat"), providerSet(4, "repeat")])),
    ingest(separate, workout([providerSet(1, "second"), providerSet(3, "first")])),
  ]);
  assert.deepEqual([unresolved.createdSets, unresolved.unchangedSets, unresolved.ambiguousSets], [0, 1, 2]);
  assert.deepEqual(await setsFor(ambiguous), prior);
  assert.equal(unresolved.latestVerifiedSessionId, null);
  assert.equal(moved.updatedSets, 2);
  assert.deepEqual((await setsFor(separate)).map(row => row.id), ["original-b", "original-a"]);
  const competing = await ingest(separate, workout([providerSet(1, "second"), providerSet(1, "")]));
  assert.equal(competing.ambiguousSets, 2);
  const identical = workout([providerSet(1, "second"), providerSet(2, "late"), providerSet(3, "first")]);
  const [left, right] = await Promise.all([ingest(separate, identical), ingest(separate, { ...identical, source_id: "other-source-id" })]);
  assert.deepEqual([left.createdSets, right.createdSets].sort(), [0, 1]);
  assert.equal((await setsFor(separate)).length, 3);
  assert.equal((await fixture.pool.query("SELECT 1 FROM training.sessions WHERE user_id=$1", [separate])).rowCount, 1);
  assert.deepEqual(await setsFor(ambiguous), prior);
});

test("R1 allocates a new ID when a late set reuses the original position of a moved set", async () => {
  const user = "late-set-owner";
  await seedAccount(fixture.pool, user, { boostcamp: true, files: true });
  assert.equal((await ingest(user, workout([providerSet(1, "repeat")]))).createdSets, 1);
  const [original] = await setsFor(user);
  await recording(user, original.id, original.source_page_id, '["shared-anchor","exercise-1","repeat"]');
  assert.equal((await ingest(user, workout([providerSet(2, "repeat")]))).updatedSets, 1);
  const expanded = workout([providerSet(1, "repeat", 22), providerSet(2, "repeat")]);
  assert.equal((await ingest(user, expanded)).createdSets, 1);
  const result = await setsFor(user);
  assert.equal(result.length, 2);
  assert.notEqual(result[0].id, original.id);
  assert.deepEqual(result[1], { ...original, set_position: 2 });
  const { attachmentCounts, listMedia } = await import("../../dist/src/domains/fitness-media/service.js");
  const { items: [video] } = await listMedia(user, "training", { limit: 1, offset: 0 });
  assert.equal(video.training.unresolved, false);
  assert.equal(video.training.set.id, original.id);
  assert.equal(video.training.set.order, 2);
  assert.deepEqual((await attachmentCounts(user)).sets, [{
    pageId: original.source_page_id, setId: original.id, identity: '["shared-anchor","exercise-1","repeat",[20,6,2,null]]', count: 1,
  }]);
  assert.equal((await ingest(user, expanded)).unchangedSets, 2);
  assert.deepEqual(await setsFor(user), result);
});

test("historical sessions share snapshot recognition, adherence and comparisons with MCP", async () => {
  const { saveProgram } = await import("../../dist/src/domains/training/boostcamp-program.js");
  const { trainingAnalytics } = await import("../../dist/src/domains/training/service.js");
  const { registerTrainingTools } = await import("../../dist/src/domains/training/mcp-tools.js");
  const user = "history-program-owner";
  await seedAccount(fixture.pool, user, { boostcamp: true });

  const set = { target: 8, targetMin: null, targetMax: null, targetType: "reps", targetUnit: "minutes",
    intensity: [8], intensityUnit: "RPE", source: "", from: "" };
  const slot = (id, alternatives = []) => ({
    id, key: "", name: id, type: "", muscles: [], note: "", alternatives, sets: [set, set],
  });
  const workoutAt = (week, day, name, exercises) => ({
    id: `week:${week}:day:${day}`, week, day, name, exercises,
  });
  const workouts = [
    ...[0, 1, 2, 3].map(week => workoutAt(week, 0, "Training", [slot("other")])),
    workoutAt(4, 0, "Limbs B", [slot("first"), slot("second", ["substitute"]), slot("skipped")]),
    workoutAt(4, 1, "Torso B", [slot("other")]),
    workoutAt(4, 2, "Limbs A", [slot("first")]),
    workoutAt(4, 3, "Limbs B", [slot("first"), slot("second", ["substitute"]), slot("skipped")]),
    workoutAt(5, 0, "Torso A", [slot("first"), slot("second", ["substitute"])]),
  ];
  const plan = { programId: "main", enrollmentId: "run", week: 5, day: 0,
    snapshot: { title: "Test plan", variation: "", variationIndex: 0, workouts } };
  const save = async (value, observed, effective = null) => {
    const version = await inTransaction(postgresPool(), client => saveProgram(client, user, value));
    await fixture.pool.query(`
      UPDATE training.boostcamp_program_versions SET observed_at=$3,effective_at=$4
      WHERE user_id=$1 AND 'v'||major||'.'||minor=$2
    `, [user, version.version, observed, effective]);
  };
  await save(plan, "2026-01-05T00:00:00Z");
  const changed = structuredClone(plan);
  changed.snapshot.workouts.find(workout => workout.week === 5 && workout.day === 0).name = "Revised upper";
  await save(changed, "2026-01-08T00:00:00Z");
  const later = structuredClone(changed);
  later.snapshot.workouts.find(workout => workout.week === 5 && workout.day === 0).name = "Verified upper";
  await save(later, "2026-01-12T00:00:00Z", "2026-01-10T00:00:00Z");
  const different = { ...plan, programId: "second-plan", enrollmentId: "other-run",
    snapshot: { ...plan.snapshot, title: "Other plan" } };
  await save(different, "2026-01-14T00:00:00Z");

  const row = (exercise_id, exercise_order, number, weight = 20) => ({
    ...providerSet(number, exercise_id + number, weight), exercise_id, exercise_order,
    exercise: exercise_id, source_name: exercise_id, reps: 8, note: "Barbell",
  });
  const log = (id, date, title, sets, programContext) => ({
    ...workout(sets), key: id, source_id: id, started: `2026-01-${date}T11:00:00Z`,
    title, day: "Incorrect legacy split", program: "Test plan", program_context: programContext,
  });
  const context = { programId: "main", enrollmentId: "run", week: 5, day: 0 };
  const historical = log("history", "02", "Week 5 · Day 4", [
    row("substitute", 1, 1), row("substitute", 1, 2), row("first", 2, 1), row("extra", 3, 1),
  ]);
  const laterRow = (id, date, context, weight) => log(id, date, "Week 6 · Day 1", [
    row("first", 1, 1, weight), row("first", 1, 2, weight), row("second", 2, 1), row("second", 2, 2),
  ], context);
  await inTransaction(postgresPool(), client => saveWorkouts(client, user, [
    historical,
    laterRow("baseline-upper", "03", context, 20),
    laterRow("observed-first", "06", context, 21),
    laterRow("observed-revision", "09", context, 22),
    laterRow("verified-revision", "11", context, 23),
    laterRow("different", "15", { ...context, programId: "second-plan", enrollmentId: "other-run" }, 24),
    laterRow("unknown", "16", { ...context, programId: "not-imported" }, 25),
  ]));

  const { sessions } = await trainingAnalytics(user);
  const byId = Object.fromEntries(sessions.map(session => [session.id.replace("workout:", ""), session]));
  assert.deepEqual(Object.values(byId).map(session => [session.split, session.association.version, session.association.provenance]), [
    [null, null, "unknown"],
    ["Torso A", "v2.0", "observed"],
    ["Verified upper", "v1.2", "verified"],
    ["Revised upper", "v1.1", "observed"],
    ["Torso A", "v1.0", "observed"],
    ["Torso A", "v1.0", "baseline"],
    ["Limbs B", "v1.0", "baseline"],
  ]);
  assert.equal(byId.history.association.identity, "position");
  assert.deepEqual(byId.history.exercises.map(exercise => exercise.name), ["substitute", "first", "extra"]);
  assert.deepEqual(byId.history.adherence, {
    prescribed: 6, matched: 3, incomplete: ["first"], skipped: ["skipped"], additional: ["extra"],
    substitutions: [{ planned: "second", recorded: "substitute" }], ambiguous: 0,
  });
  assert.equal(byId["baseline-upper"].adherence.matched, 4);
  assert.equal(byId["observed-first"].exercises[0].performance.previous.id, "workout:baseline-upper");
  assert.equal(byId["observed-first"].exercises[0].performance.personalRecord, true);
  assert.equal(byId.history.exercises[1].performance.personalRecord, false);

  const tools = new Map();
  registerTrainingTools({ registerTool: (name, _config, execute) => tools.set(name, execute) }, user,
    (_scope, execute) => execute());
  const output = await tools.get("get_training_session")({ ids: ["workout:observed-first", "workout:different"],
    comparePrevious: 2, includePlan: true });
  assert.deepEqual(output.sessions[0].association, byId["observed-first"].association);
  assert.deepEqual(output.sessions[0].adherence, byId["observed-first"].adherence);
  assert.equal(output.sessions[0].comparisons[0].id, "workout:baseline-upper");
  assert.deepEqual(output.sessions[1].comparisons, []);
  const listed = await tools.get("list_training_sessions")({ split: "Limbs B", limit: 20, offset: 0, includeSets: false });
  assert.deepEqual(listed.items.map(session => session.id), ["workout:history"]);
});

const times = async (user, id) => {
  const { rows: [row] } = await fixture.pool.query(
    "SELECT day::text,started_at,completed_at,duration_seconds FROM training.sessions WHERE user_id=$1 AND id=$2", [user, id]);
  return [row.day, row.started_at?.toISOString() ?? null, row.completed_at?.toISOString() ?? null, row.duration_seconds];
};

test("Boostcamp's time is the start and the recorded duration gives the end", async () => {
  const user = "workout-times";
  await seedAccount(fixture.pool, user, { boostcamp: true });
  const late = { ...workout([providerSet(1, "a")]), started: "2026-01-03T22:30:00Z", duration_seconds: null };
  const id = "workout:provider-workout";
  const first = await ingest(user, late);
  assert.equal(first.latestWorkoutFinishedAt, "2026-01-03T22:30:00.000Z");
  assert.deepEqual(await times(user, id), ["2026-01-03", "2026-01-03T22:30:00.000Z", null, null]);
  const { listSessions } = await import("../../dist/src/domains/physical-activity/store.js");
  const { trainingAnalytics } = await import("../../dist/src/domains/training/service.js");
  const listed = async () => (await listSessions(user)).items[0];
  assert.equal((await listed()).startedAt.toISOString(), "2026-01-03T22:30:00.000Z");
  assert.equal((await trainingAnalytics(user)).sessions[0].completedAt, null);

  const result = await ingest(user, { ...late, duration_seconds: 6000 });
  assert.equal(result.latestWorkoutFinishedAt, "2026-01-04T00:10:00.000Z");
  const complete = ["2026-01-03", "2026-01-03T22:30:00.000Z", "2026-01-04T00:10:00.000Z", 6000];
  assert.deepEqual(await times(user, id), complete);
  // A later sync without the duration keeps the known end.
  await ingest(user, late);
  assert.deepEqual(await times(user, id), complete);
  const { sessions: [session] } = await trainingAnalytics(user);
  assert.deepEqual([session.startedAt, session.completedAt], complete.slice(1, 3));
  assert.equal((await listed()).completedAt.toISOString(), complete[2]);
});

test("Migration 0051 repairs stored times and the split seated row, and the next sync changes nothing", async () => {
  const { pool } = fixture;
  const user = "split-row", row = "Seated Row (Machine)";
  const series = side => `["seated row machine","row-1","equipment",${side}]`;
  await seedAccount(pool, user, { files: true, boostcamp: true });
  const add = async (id, hour, start, duration, side) => {
    const at = `2026-01-0${hour}T17:18:36Z`;
    await pool.query("INSERT INTO training.sessions (user_id,id,provider_anchor,day,started_at,completed_at,duration_seconds) VALUES ($1,$2,$2,($3::timestamptz)::date,$4,$3,$5)",
      [user, id, at, start === "same" ? at : start, duration]);
    await pool.query("INSERT INTO training.exercise_variants (user_id,series,provider_id,name,aliases,mode,per_side) VALUES ($1,$2,'row-1',$3,ARRAY['seated row machine'],'equipment',$4) ON CONFLICT DO NOTHING",
      [user, series(side), row, side]);
    for (const n of [1, 2]) await pool.query(`INSERT INTO training.sets (user_id,id,source_page_id,session_id,series,provider_set_id,signature,exercise_position,set_position,load,reps,set_type,note)
      VALUES ($1,$2,$2,$3,$4,'shared','[69,12,null,null]',1,$5,69,12,'working',$6)`,
      [user, id + n, id, series(side), n, "Gerätewert gemäß Boostcamp" + (side ? "\nPer side" : "")]);
  };
  await add("workout:old", 1, "same", 6000, false);
  await add("workout:minute", 2, "2026-01-02T17:18:00Z", 6000, true);
  await add("workout:open", 3, null, null, true);
  await add("workout:right", 4, "2026-01-04T15:38:36Z", 6000, true);
  await recording(user, "workout:open1", "workout:open1", "[]");
  await pool.query("UPDATE library.fitness_media SET exercise_id=$2 WHERE user_id=$1", [user, 'source:["row-1","equipment",true]']);
  await pool.query("INSERT INTO goals.goals (user_id,id,name,type,exercise,target,repetitions,sets,created_day,revision) VALUES ($1,'row-goal','Row','weight_reps',$2,80,8,1,'2026-01-01','one')",
    [user, series(true)]);

  const migration = await readFile(new URL("../../migrations/0051-boostcamp-times-and-sides.sql", import.meta.url), "utf8");
  const snapshot = async () => (await pool.query("SELECT id,series,note,load,reps FROM training.sets WHERE user_id=$1 ORDER BY id", [user])).rows;
  await pool.query(migration);
  const end = day => `2026-01-0${day}T18:58:36.000Z`, start = day => `2026-01-0${day}T17:18:36.000Z`;
  assert.deepEqual((await times(user, "workout:old")).slice(1), [start(1), end(1), 6000]);
  assert.deepEqual((await times(user, "workout:minute")).slice(1), [start(2), end(2), 6000]);
  assert.deepEqual((await times(user, "workout:open")).slice(1), [start(3), null, null]);
  assert.deepEqual((await times(user, "workout:right")).slice(1), ["2026-01-04T15:38:36.000Z", start(4), 6000]);
  const sets = await snapshot();
  assert.equal(sets.length, 8);
  assert.ok(sets.every(set => set.series === series(false) && set.note === "Gerätewert gemäß Boostcamp"));
  const { rows: variants } = await pool.query("SELECT series FROM training.exercise_variants WHERE user_id=$1", [user]);
  assert.deepEqual(variants, [{ series: series(false) }]);
  assert.equal((await pool.query("SELECT exercise FROM goals.goals WHERE user_id=$1", [user])).rows[0].exercise, series(false));
  assert.equal((await pool.query("SELECT exercise_id FROM library.fitness_media WHERE user_id=$1", [user])).rows[0].exercise_id, 'source:["row-1","equipment",false]');

  // Boostcamp still sends the old note. It must not add the sets a second time.
  const { prepareWorkouts } = await import("../../dist/src/integrations/providers/boostcamp-normalize.js");
  const kg = 69 / 0.45359237;
  const payload = prepareWorkouts({ "2026-01-02": [{ id: "minute", finished_at: "2026-01-02T17:18:36Z", duration_seconds: 6000, title: "Row",
    records: [{ name: row, exercise_id: "row-1", notes: "Per side", sets: [1, 2].map(() => ({ id: "shared", archived_reps: 12, archived_weight: kg, archived_weight_unit: "lb" })) }] }] },
  "2026-01-01", [], () => {}, Date.parse("2026-01-05T00:00:00Z"));
  const result = await ingest(user, payload[0]);
  assert.deepEqual([result.createdSets, result.updatedSets, result.unchangedSets, result.ambiguousSets], [0, 0, 2, 0]);
  assert.deepEqual(await snapshot(), sets);
  assert.deepEqual((await times(user, "workout:minute")).slice(1), [start(2), end(2), 6000]);
});
