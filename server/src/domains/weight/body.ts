import { accountToday } from "../../shared/account-calendar.js";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { bodyRepository } from "./repository.js";
import { postgresPool } from "../../shared/postgres.js";

const day = z.iso.date();
async function checkDay(user: string, day: string) {
  if (day > (await accountToday(user)))
    throw new HttpError(400, "Choose today or a past date.");
}
const stamp = {
  day,
  time: z
    .union([z.literal(""), z.string().regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)])
    .nullable()
    .optional(),
};
const notes = z.string().trim().max(1800).optional();
const kg = z.number().min(1).max(1000);
const revision = z.string().min(1).max(100);
const booking = z.uuid();
const body = {
  ...stamp,
  values: z.record(
    z.string().min(1).max(150),
    z.number().min(0).max(1_000_000).nullable(),
  ),
  notes: z.string().max(1800).optional(),
};
const createBody = z
  .object({ ...body, booking })
  .refine(
    (input) => Object.values(input.values).some((value) => value !== null),
    "Supply at least one measured value.",
  );
const editBody = z.object({ ...body, revision });
const createWeightBody = z.object({
  ...stamp,
  kg,
  notes,
  booking,
  rejectImportedDuplicate: z.boolean().optional(),
});
const editWeight = z.object({ ...stamp, kg, notes, revision });
const repository = () => bodyRepository(postgresPool());

function input<T>(schema: z.ZodType<T>, value: unknown): T {
  const result = schema.safeParse(value);
  if (!result.success)
    throw new HttpError(
      400,
      result.error.issues[0]?.message ?? "Invalid measurement.",
    );
  return result.data;
}

export const readWeightTarget = (user: string) => repository().target(user);
export const saveWeightTarget = (user: string, value: unknown) =>
  repository().setTarget(user, input(kg, value));

export async function readWeights(user: string, start?: string, end?: string) {
  return {
    measurements: await repository().readWeights(user, start, end),
    omitted: 0,
  };
}

export async function createWeight(user: string, body: unknown) {
  const value = input(createWeightBody, body);
  await checkDay(user, value.day);
  return repository().createWeight(
    user,
    value.booking,
    value,
    value.rejectImportedDuplicate,
  );
}

export async function updateWeight(user: string, id: string, body: unknown) {
  const value = input(editWeight, body);
  await checkDay(user, value.day);
  return repository().updateWeight(user, id, value.revision, value);
}

export async function deleteWeight(user: string, id: string, token: unknown) {
  await repository().deleteWeight(user, id, input(revision, token));
  return { id, deleted: true as const };
}

export const readBodyRows = (user: string, start?: string, end?: string) =>
  repository().readBody(user, start, end);

export async function createBodyRow(user: string, body: unknown) {
  const value = input(createBody, body);
  await checkDay(user, value.day);
  return repository().createBody(user, value.booking, value);
}

export async function updateBodyRow(user: string, id: string, body: unknown) {
  const value = input(editBody, body);
  await checkDay(user, value.day);
  return repository().updateBody(user, id, value.revision, value);
}

export async function deleteBodyRow(user: string, id: string, token: unknown) {
  await repository().deleteBody(user, id, input(revision, token));
  return { id, deleted: true as const };
}

export function registerBodyRoutes(app: FastifyInstance) {
  app.get("/weight/body/readings", (request) =>
    readBodyRows(request.principal!.id),
  );
  app.post("/weight/body/readings", (request) =>
    createBodyRow(request.principal!.id, request.body),
  );
  app.patch<{ Params: { id: string } }>(
    "/weight/body/readings/:id",
    (request) =>
      updateBodyRow(request.principal!.id, request.params.id, request.body),
  );
  app.delete<{ Params: { id: string }; Querystring: { revision?: string } }>(
    "/weight/body/readings/:id",
    async (request, reply) => {
      await deleteBodyRow(
        request.principal!.id,
        request.params.id,
        request.query.revision,
      );
      return reply.code(204).send();
    },
  );
}
