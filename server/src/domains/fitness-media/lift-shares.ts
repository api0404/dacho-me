import { fileOrigin as shareOrigin } from "../../shared/origins.js";
import { randomBytes } from "node:crypto";
import { z } from "zod";
import { postgresConnection } from "../../shared/postgres.js";
import { changeLibrarySharing } from "../library/collection-service.js";
import { epochMillis, fileColumns } from "../library/records.js";
import { inlineTypes } from "../../shared/config.js";
import {
  activityCalendar,
  defaultActivityZone,
  shiftDay,
} from "../activity/model.js";
import { HttpError } from "../../shared/errors.js";
import type { FileRecord } from "../../shared/types.js";
import { modulesFor } from "../identity/modules.js";
import { previewToken } from "../../shared/intent.js";
import { epley } from "../training/strength.js";
import { readWeights } from "../weight/body.js";
import { authorizeMedia } from "./file-policy.js";
import type { LiftCardDetails, LiftStats } from "./lift-card.js";
import { describeTraining, trainingReferences } from "./references.js";
import { recordingForShare } from "./service.js";

export const liftShareInput = z.strictObject({
  revision: z.string().regex(/^[A-Za-z0-9_-]{43}$/),
  caption: z.string().trim().max(280).default(""),
  includeDate: z.boolean().default(false),
  statistics: z
    .array(z.enum(["estimated", "improvement", "bodyweight"]))
    .max(3)
    .default([]),
  expiry: z.enum(["1d", "7d", "30d", "never"]).default("7d"),
});

type Snapshot = LiftCardDetails & { caption: string };
type ShareRow = {
  token: string;
  media_id: string;
  snapshot: string;
  created_at: number;
  expires_at: number | null;
};
type TrainingSet = NonNullable<
  ReturnType<Awaited<ReturnType<typeof trainingReferences>>["sets"]["get"]>
>;
const sharePath = (token: string) => "/view/pr/" + token;
const loadNumber = new Intl.NumberFormat("en", { maximumFractionDigits: 10 });

function publicMetadata(row: ShareRow) {
  return {
    url: shareOrigin + sharePath(row.token),
    createdAt: row.created_at,
    expiresAt: row.expires_at,
    details: JSON.parse(row.snapshot) as Snapshot,
  };
}

const shareColumns = `s.token,s.media_id,s.snapshot,${epochMillis("s.created_at")} AS created_at,${epochMillis("s.expires_at")} AS expires_at`;
async function activeShare(mediaId: string) {
  const {
    rows: [share],
  } = await postgresConnection().query<ShareRow>(
    `
    SELECT ${shareColumns} FROM library.lift_shares s WHERE s.media_id=$1
      AND (s.expires_at IS NULL OR s.expires_at>CURRENT_TIMESTAMP)
  `,
    [mediaId],
  );
  return share;
}

function compareWhen(a: TrainingSet, b: TrainingSet) {
  if (a.session === b.session) {
    return a.exercise === b.exercise &&
      a.set.order !== null &&
      b.set.order !== null &&
      a.set.order !== b.set.order
      ? Math.sign(a.set.order - b.set.order)
      : null;
  }
  if (a.session.day && b.session.day && a.session.day !== b.session.day)
    return a.session.day.localeCompare(b.session.day);
  const startA = a.session.startedAt ?? a.session.completedAt;
  const startB = b.session.startedAt ?? b.session.completedAt;
  if (startA && startB) {
    const delta = Date.parse(startA) - Date.parse(startB);
    if (delta) return Math.sign(delta);
  }
  return null;
}

function previousBest(linked: TrainingSet, sets: Iterable<TrainingSet | null>) {
  const { exercise, set } = linked;
  if (
    !exercise.mediaExerciseId ||
    !["barbell", "dumbbell", "equipment", "weighted"].includes(exercise.mode) ||
    set.setType === "warmup" ||
    set.load === null ||
    set.load <= 0 ||
    set.reps === null ||
    !Number.isSafeInteger(set.reps) ||
    set.reps < 1
  )
    return null;
  let best: number | null = null;
  for (const other of sets) {
    if (
      !other ||
      other === linked ||
      other.exercise.mediaExerciseId !== exercise.mediaExerciseId ||
      other.set.setType === "warmup" ||
      other.set.reps !== set.reps ||
      other.set.load === null ||
      other.set.load <= 0
    )
      continue;
    const when = compareWhen(other, linked);
    if (when === -1) best = Math.max(best ?? 0, other.set.load);
    if (when !== 1 && other.set.load >= set.load) return null;
  }
  return best;
}

function liftLabel(training: ReturnType<typeof describeTraining>) {
  const { set, exercise } = training;
  if (!set || !exercise) return null;
  const { load, reps } = set;
  const mode = exercise.mode;
  const loadLabel =
    mode === "bodyweight" && (load === null || load === 0)
      ? "Bodyweight"
      : load === null
        ? null
        : `${mode === "weighted" ? "+" : ""}${loadNumber.format(load)} kg${mode === "dumbbell" ? " per dumbbell" : mode === "assisted" ? " assistance" : ""}`;
  if (reps === null) return loadLabel;
  return loadLabel
    ? `${loadLabel} × ${reps}${exercise.perSide ? " per side" : ""}`
    : `${reps} reps${exercise.perSide ? " per side" : ""}`;
}

const comparisonNumber = new Intl.NumberFormat("en", {
  minimumFractionDigits: 2,
  maximumFractionDigits: 2,
});
const estimatedNumber = new Intl.NumberFormat("en", {
  maximumFractionDigits: 1,
});

function estimate(linked: TrainingSet) {
  const { exercise, set } = linked;
  if (
    !["barbell", "dumbbell"].includes(exercise.mode) ||
    set.setType === "warmup" ||
    set.load === null ||
    set.load <= 0 ||
    set.reps === null ||
    !Number.isInteger(set.reps) ||
    set.reps < 2 ||
    set.reps > 10
  )
    return null;
  const perDumbbell = exercise.mode === "dumbbell" ? " per dumbbell" : "";
  return `${estimatedNumber.format(epley(set.load, set.reps))} kg${perDumbbell}`;
}

function weightDate(linked: TrainingSet) {
  const { exercise, set, session } = linked;
  if (
    exercise.mode !== "barbell" ||
    set.load === null ||
    set.load <= 0 ||
    set.setType === "warmup"
  )
    return null;
  const instant = Date.parse(session.startedAt ?? session.completedAt ?? "");
  return (
    session.day ||
    (Number.isFinite(instant)
      ? activityCalendar(defaultActivityZone).dayAt(instant)
      : null)
  );
}

async function weightRatio(user: string, linked: TrainingSet, day: string) {
  const result = await readWeights(user, shiftDay(day, -7), day).catch(
    () => null,
  );
  const started = linked.session.startedAt ?? linked.session.completedAt;
  // Same-day measurements recorded after a known workout start are excluded.
  const measurement = result?.measurements
    .filter(
      (entry) =>
        entry.day !== day ||
        !started ||
        !entry.time ||
        Date.parse(entry.stamp) <= Date.parse(started),
    )
    .sort(
      (a, b) =>
        b.day.localeCompare(a.day) ||
        b.time.localeCompare(a.time) ||
        b.recordedAt.localeCompare(a.recordedAt),
    )[0];
  return measurement && linked.set.load !== null
    ? comparisonNumber.format(linked.set.load / measurement.kg) + "×"
    : null;
}

async function shareDraft(
  user: string,
  row: Awaited<ReturnType<typeof recordingForShare>>,
  includeBodyweight: boolean,
) {
  const details: LiftCardDetails = {
    title: "Exercise video",
    lift: null,
    pr: null,
    day: row.day,
  };
  const optionalStats: LiftStats = {};
  let canCheckBodyweight = false;
  if (row.setPageId || row.exerciseId) {
    const refs = await trainingReferences(user);
    const training = describeTraining(row, refs);
    const linked = row.setPageId ? refs.sets.get(row.setPageId) : null;
    details.title = training.exercise?.name || details.title;
    details.lift = liftLabel(training);
    details.day = training.session?.day ?? row.day;
    if (training.set && linked) {
      const best = previousBest(linked, refs.sets.values());
      const estimated = estimate(linked);
      if (estimated) optionalStats.estimated = estimated;
      if (best !== null && linked.set.load !== null) {
        details.pr = `${linked.set.reps}-rep PR`;
        const perDumbbell =
          linked.exercise.mode === "dumbbell" ? " per dumbbell" : "";
        optionalStats.improvement = `+${loadNumber.format(linked.set.load - best)} kg${perDumbbell}`;
      }
      const day = weightDate(linked);
      if (day && (await modulesFor(user)).weight) {
        canCheckBodyweight = true;
        if (includeBodyweight) {
          const ratio = await weightRatio(user, linked, day);
          if (ratio) optionalStats.bodyweight = ratio;
        }
      }
    }
  }
  return {
    details,
    optionalStats,
    canCheckBodyweight,
    revision: previewToken([
      user,
      row.id,
      row.updatedAt,
      details,
      optionalStats,
    ]),
  };
}

export async function inspectLiftShare(
  user: string,
  mediaId: string,
  includeBodyweight = false,
) {
  await authorizeMedia(user, "training");
  const row = await recordingForShare(user, mediaId);
  const share = await activeShare(row.id);
  if (share) return { share: publicMetadata(share) };
  return await shareDraft(user, row, includeBodyweight);
}

export async function createLiftShare(
  user: string,
  mediaId: string,
  input: z.output<typeof liftShareInput>,
) {
  await authorizeMedia(user, "training");
  const row = await recordingForShare(user, mediaId);
  const draft = await shareDraft(
    user,
    row,
    input.statistics.includes("bodyweight"),
  );
  if (input.revision !== draft.revision)
    throw new HttpError(
      409,
      "Training details changed. Review the preview again before sharing.",
    );
  return changeLibrarySharing(user, async () => {
    const db = postgresConnection();
    const latest = await recordingForShare(user, mediaId);
    if (latest.updatedAt !== row.updatedAt)
      throw new HttpError(
        409,
        "Recording details changed. Review the preview again before sharing.",
      );
    const existing = await activeShare(mediaId);
    if (existing)
      throw new HttpError(409, "This recording already has a share link.");
    await db.query("DELETE FROM library.lift_shares WHERE media_id=$1", [
      mediaId,
    ]);
    const stamp = Date.now();
    const days = { "1d": 1, "7d": 7, "30d": 30, never: null }[input.expiry];
    const stats = Object.fromEntries(
      input.statistics.flatMap((key) => {
        const value = draft.optionalStats[key];
        return value ? [[key, value]] : [];
      }),
    );
    const share: ShareRow = {
      token: randomBytes(24).toString("base64url"),
      media_id: mediaId,
      created_at: stamp,
      expires_at: days === null ? null : stamp + days * 86_400_000,
      snapshot: JSON.stringify({
        ...draft.details,
        day: input.includeDate ? draft.details.day : null,
        caption: input.caption,
        ...(Object.keys(stats).length ? { stats } : {}),
      }),
    };
    await db.query(
      `
      INSERT INTO library.lift_shares (token,media_id,snapshot,created_at,expires_at) VALUES ($1,$2,$3,$4,$5)
    `,
      [
        share.token,
        share.media_id,
        share.snapshot,
        new Date(share.created_at),
        share.expires_at === null ? null : new Date(share.expires_at),
      ],
    );
    return { share: publicMetadata(share) };
  });
}

export async function revokeLiftShare(user: string, mediaId: string) {
  await authorizeMedia(user, "training");
  return changeLibrarySharing(user, async () => {
    await recordingForShare(user, mediaId);
    await postgresConnection().query(
      "DELETE FROM library.lift_shares WHERE media_id=$1",
      [mediaId],
    );
    return { revoked: true };
  });
}

export async function exportLiftShares(user: string) {
  const { rows } = await postgresConnection().query<ShareRow>(
    `
    SELECT ${shareColumns} FROM library.lift_shares s JOIN library.fitness_media m ON m.id=s.media_id WHERE m.user_id=$1
    ORDER BY s.created_at DESC
  `,
    [user],
  );
  return rows.map((row) => ({ mediaId: row.media_id, ...publicMetadata(row) }));
}

export async function readPublicLiftShare(token: string) {
  const missing = () => new HttpError(404, "This share link is unavailable.");
  if (!/^[A-Za-z0-9_-]{32}$/.test(token)) throw missing();
  const {
    rows: [record],
  } = await postgresConnection().query<FileRecord & { snapshot: string }>(
    `
    SELECT ${fileColumns},s.snapshot FROM library.lift_shares s
    JOIN library.fitness_media m ON m.id=s.media_id AND m.category='recording'
    JOIN library.files f ON (f.id,f.user_id)=(m.file_id,m.user_id)
    JOIN identity."user" u ON u.id=m.user_id AND NOT coalesce(u.banned,false)
    WHERE s.token=$1 AND (s.expires_at IS NULL OR s.expires_at>CURRENT_TIMESTAMP)
      AND (f.expires_at IS NULL OR f.expires_at>CURRENT_TIMESTAMP) AND f.status='ready' AND f.final_hash IS NOT NULL
  `,
    [token],
  );
  if (
    !record ||
    !record.mime.startsWith("video/") ||
    !inlineTypes.has(record.mime)
  )
    throw missing();
  const grants = await modulesFor(record.user_id);
  if (!grants.files || !grants.boostcamp) throw missing();
  return {
    token,
    file: record,
    details: JSON.parse(record.snapshot) as Snapshot,
  };
}
