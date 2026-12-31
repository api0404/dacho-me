import {
  transport,
  object,
  rows,
  text,
  ProviderHttpError,
  type JsonObject,
  type Transport,
} from "./http.js";
import { prepareWorkouts, durationSeconds } from "./boostcamp-normalize.js";
import { readProgram } from "./boostcamp-program.js";
import { boostcampHeaders, inspectProgramApi } from "./boostcamp-audit.js";
import { workoutSchema } from "../../domains/training/import-contract.js";
export type { Workout } from "../../domains/training/import-contract.js";
import { z } from "zod";
import { programResultSchema } from "../../domains/training/boostcamp-program.js";

export const programAuditSchema = z.object({
  checkedAt: z.iso.datetime({ offset: true }),
  state: z.literal("discovery_only"),
  sources: z
    .array(
      z.object({
        source: z.enum([
          "sync_pull_program_tables",
          "enrolled_programs",
          "home_programs",
          "program_details_1",
          "program_details_2",
        ]),
        status: z.enum(["ok", "invalid", "unavailable", "not_available"]),
        fields: z
          .array(
            z.object({
              path: z.string().max(512),
              types: z
                .array(
                  z.enum([
                    "object",
                    "array",
                    "null",
                    "boolean",
                    "number",
                    "string",
                  ]),
                )
                .max(6),
              counts: z.array(z.number().int().nonnegative()).max(8).optional(),
              states: z.array(z.string().max(32)).max(20).optional(),
            }),
          )
          .max(90),
      }),
    )
    .max(5),
});
const outcomeSchema = z.object({
  programAudit: programAuditSchema.optional().catch(undefined),
  programResult: programResultSchema.optional().catch(undefined),
  ok: z.boolean(),
  code: z.string().optional(),
  refreshToken: z.string().optional(),
  workouts: z.array(workoutSchema).optional(),
  review: z
    .array(
      z.object({
        code: z.string(),
        workout: z.string().optional(),
        date: z.string().optional(),
        exercise: z.string().optional(),
        number: z.number().int().optional(),
      }),
    )
    .optional(),
  reviewCount: z.number().int().optional(),
});
type Outcome = z.infer<typeof outcomeSchema>;

// Public Firebase client identifier from the upstream Boostcamp web client.
const firebaseKey = "AIzaSyAEJcoGF-5ueF3bvaujcJm2PUV7RHKQwTw";
const loginUrl =
  "https://www.googleapis.com/identitytoolkit/v3/relyingparty/verifyPassword?key=" +
  firebaseKey;
const refreshUrl =
  "https://securetoken.googleapis.com/v1/token?key=" + firebaseKey;
export function validateHistory(payload: JsonObject) {
  if (payload.success === false || payload.error)
    throw new Error("Invalid history");
  const history = object(payload.data);
  for (const [key, value] of Object.entries(history)) {
    if (
      !/^\d{4}-\d{2}-\d{2}$/.test(key) ||
      !Number.isFinite(Date.parse(key)) ||
      new Date(key).toISOString().slice(0, 10) !== key
    )
      throw new Error("Invalid history date");
    rows(value);
  }
  return history;
}
export function validateDurations(payload: JsonObject) {
  const section = object(
    object(object(payload.data).paged).program_workout_log,
  );
  if (section.hasMore !== false) throw new Error("Incomplete duration history");
  const seen = new Set<string>(),
    durations = new Map<string, number>(),
    logs = new Map<string, JsonObject>();
  for (const row of rows(section.updated)) {
    if (typeof row.id !== "string" || !row.id || seen.has(row.id))
      throw new Error("Invalid duration identity");
    seen.add(row.id);
    logs.set(row.id, row);
    const seconds = durationSeconds(row.duration);
    if (row.status === "done" && seconds !== null)
      durations.set(row.id, seconds);
  }
  return { durations, logs };
}
export async function syncBoostcamp(
  input: Record<string, unknown>,
  send: Transport,
  now = Date.now(),
): Promise<Outcome> {
  const started = Date.now();
  const rotation: { refreshToken?: string } = {};
  try {
    if (input.operation === "connect") {
      const result = await send(
        loginUrl,
        {
          email: input.email,
          password: input.password,
          returnSecureToken: true,
        },
        {},
        { attempts: 1 },
      );
      const token = text(result.refreshToken);
      if (!token || !text(result.idToken)) throw new Error("Invalid login");
      return { ok: true, refreshToken: token };
    }
    if (input.operation !== "sync") throw new Error("Invalid operation");
    const tokens = await send(
      refreshUrl,
      new URLSearchParams({
        grant_type: "refresh_token",
        refresh_token: text(input.refreshToken),
      }).toString(),
    ).catch((error) => {
      if (
        error instanceof ProviderHttpError &&
        [400, 401, 403].includes(error.status ?? 0)
      )
        throw new Error("reauth");
      throw error;
    });
    const token = text(tokens.id_token),
      renewed = text(tokens.refresh_token);
    if (!token) throw new Error("Invalid refresh");
    if (renewed && renewed !== input.refreshToken)
      rotation.refreshToken = renewed;
    const history = validateHistory(
      await send(
        "https://newapi.boostcamp.app/api/www/programs/history",
        { timezone_offset: 0 },
        boostcampHeaders(token),
      ),
    );
    let pull: JsonObject | undefined;
    const getPull = () =>
      send(
        "https://newapi.boostcamp.app/api/data/sync/v3/pull",
        {},
        {
          Authorization: "Bearer " + token,
          Origin: "https://www.boostcamp.app",
          Referer: "https://www.boostcamp.app/",
          "User-Agent": "Mozilla/5.0",
        },
      );
    if (Object.values(history).some((value) => rows(value).length)) {
      pull = await getPull();
      const { durations, logs } = validateDurations(pull);
      for (const value of Object.values(history))
        for (const row of rows(value)) {
          const id = String(row.id ?? "");
          if (durations.has(id)) row.duration_seconds = durations.get(id);
          if (logs.has(id)) row._program_log = logs.get(id);
        }
    }
    let programResult: unknown = {
        state: "unavailable",
        reason: "probe_not_completed",
      },
      programAudit: unknown;
    if (Date.now() - started < 540000) {
      try {
        pull ??= await getPull();
        const programPull = pull;
        const audit = await inspectProgramApi(
          send,
          token,
          programPull,
          input.probeProgram === true,
          (home) => {
            programResult = readProgram(programPull, home);
          },
        );
        if (input.probeProgram === true) programAudit = audit;
      } catch {
        /* Program discovery is independent of verified history. */
      }
    }
    const exercises = rows(input.exercises ?? []).map((r) => ({
      providerId: text(r.providerId),
      name: text(r.name),
    }));
    const review: NonNullable<Outcome["review"]> = [];
    let reviewCount = 0;
    const expected = new Set([
      "warmup",
      "skipped_or_incomplete_set",
      "workout_incomplete",
      "preview",
    ]);
    const workouts = prepareWorkouts(
      history,
      text(input.cutoff),
      exercises,
      (code, fields = {}) => {
        if (expected.has(code)) return;
        reviewCount++;
        if (review.length < 30) {
          const item: NonNullable<Outcome["review"]>[number] = { code };
          for (const key of ["workout", "date", "exercise"] as const)
            if (typeof fields[key] === "string")
              item[key] = fields[key].slice(0, 160);
          if (typeof fields.number === "number") item.number = fields.number;
          review.push(item);
        }
      },
      now,
      text(input.timezone) || undefined,
    );
    return outcomeSchema.parse({
      ok: true,
      ...rotation,
      workouts,
      review,
      reviewCount,
      programAudit,
      programResult,
    });
  } catch (error) {
    return {
      ok: false,
      code:
        error instanceof ProviderHttpError
          ? "http_" + (error.status ?? 0)
          : error instanceof Error && error.message === "reauth"
            ? "reauth"
            : "upstream",
      ...rotation,
    };
  }
}
export async function runBoostcamp(
  input: Record<string, unknown>,
  timeout: number,
): Promise<Outcome> {
  return syncBoostcamp(input, transport(AbortSignal.timeout(timeout)));
}
