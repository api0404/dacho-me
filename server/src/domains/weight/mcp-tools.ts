import {
  accountTimezone,
  accountToday,
} from "../../shared/account-calendar.js";
import type { Scope } from "../integrations/oauth.js";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { shiftDay } from "../../shared/calendar.js";
import { recordsChanged } from "../../shared/record-events.js";
import { serialize } from "../../shared/serialize.js";
import { effectiveWeightSettings } from "../goals/service.js";
import { withAccountWrite } from "../identity/account-deletion.js";
import {
  dateRange,
  dates,
  day,
  itemResults,
  pageInput,
  pageOf,
  readHints,
  security,
  type RunTool,
} from "../integrations/tool-contract.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import {
  createBodyRow,
  createWeight,
  deleteBodyRow,
  deleteWeight,
  readBodyRows,
  readWeights,
  updateBodyRow,
  updateWeight,
} from "./body.js";
import { dailyValues, dayNumber, rollingTrend, summary } from "./trend.js";

const time = z
  .string()
  .regex(/^(?:[01]\d|2[0-3]):[0-5]\d$/)
  .describe(
    "Local measurement time in the account timezone, HH:mm. A new entry for today without a time gets the current time.",
  );
const kg = z.number().min(1).max(1000);
const values = z
  .record(
    z.string().min(1).max(150),
    z.number().min(0).max(1_000_000).nullable(),
  )
  .describe(
    "Keys from get_body.measurementTypes. Use the configured unit. Record systolic and diastolic blood pressure together; heart rate is optional.",
  );
const location = { day, time: time.optional() };
const notes = z.string().max(1800);
const key = { requestId: z.uuid() };
const record = { id: z.uuid(), revision: z.string().min(1).max(100) };
const log = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("weight"),
    ...key,
    ...location,
    kg,
    notes: notes.optional(),
  }),
  z.object({
    type: z.literal("measurements"),
    ...key,
    ...location,
    values: values.refine(
      (values) => Object.values(values).some((value) => value !== null),
      "Supply at least one measured value.",
    ),
    notes: notes.optional(),
  }),
]);
const correction = z.discriminatedUnion("type", [
  z.object({
    type: z.literal("weight"),
    ...key,
    ...record,
    delete: z.boolean().default(false),
    day: day.optional(),
    time: time.nullable().optional(),
    kg: kg.optional(),
    notes: notes.optional(),
  }),
  z.object({
    type: z.literal("measurements"),
    ...key,
    ...record,
    delete: z.boolean().default(false),
    day: day.optional(),
    time: time.nullable().optional(),
    values: values.optional(),
    notes: notes.optional(),
  }),
]);
const dateOf = (x: number) =>
  new Date(Math.floor(x) * 86_400_000).toISOString().slice(0, 10);
export async function bodyReport(
  user: string,
  input: {
    start?: string;
    end?: string;
    includeRaw: boolean;
    limit: number;
    offset: number;
  },
) {
  const { start, end } = dates(input, 90, await accountToday(user));
  const [weight, body, target] = await Promise.all([
    readWeights(user, shiftDay(start, -27), end),
    readBodyRows(user, start, end),
    effectiveWeightSettings(user),
  ]);
  const points = dailyValues(weight.measurements);
  const range = weight.measurements.filter((row) => row.day >= start);
  const trend = points.filter((point) => point.x >= dayNumber(start));
  const rows = body.rows.filter((row) => row.day >= start && row.day <= end);
  return {
    start,
    end,
    timezone: await accountTimezone(user),
    weightTargetKg: target.target,
    targetSource: target.goalsManaged ? "goal" : "none",
    weightGoalDirection: target.direction,
    measurements: range.length,
    measuredDays: trend.length,
    omittedWeightRows: weight.omitted,
    measurementTypes: body.fields,
    measurementDefinitions: body.fieldDefinitions,
    ...(input.includeRaw && {
      weight: pageOf([...range].reverse(), input),
      otherMeasurements: pageOf(rows, input),
    }),
    dailyWeight: trend.map((point) => ({ day: dateOf(point.x), kg: point.kg })),
    rollingWeight: rollingTrend(points)
      .filter((point) => point.x >= dayNumber(start))
      .map((point) => ({ day: dateOf(point.x), kg: point.kg })),
    changeKg: trend.length >= 2 ? trend.at(-1)!.kg - trend[0].kg : null,
    trendAtEnd: summary(points, dayNumber(end)),
    otherTrends: body.fields.map((field) => {
      const series = [...rows]
        .reverse()
        .flatMap((row) =>
          row.values
            .filter((value) => value.field === field)
            .map((value) => ({ day: row.day, value: value.value })),
        );
      return {
        field,
        count: series.length,
        first: series[0] ?? null,
        latest: series.at(-1) ?? null,
        change:
          series.length >= 2 ? series.at(-1)!.value - series[0].value : null,
      };
    }),
  };
}

export function registerBodyTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  const write = (operation: () => Promise<Record<string, unknown>>) =>
    run("body:write", () =>
      withAccountWrite(user, () =>
        serialize("weight-user:" + user, async () => {
          try {
            return await operation();
          } finally {
            recordsChanged(user);
          }
        }),
      ),
    );
  const trends = async () => {
    try {
      const body = await bodyReport(user, {
        start: shiftDay(await accountToday(user), -29),
        includeRaw: false,
        limit: 1,
        offset: 0,
      });
      const { trendAtEnd, changeKg, otherTrends } = body;
      return { trendAtEnd, changeKg, otherTrends, body };
    } catch {
      return { trendsUnavailable: true };
    }
  };
  if (has("body:read"))
    server.registerTool(
      "get_body",
      {
        description:
          "Read daily median weight (kg), seven-day rolling trend, configured weight target and body measurement history. Set includeRaw for editable IDs and revisions. Body fields use the account's existing measurement units.",
        annotations: readHints,
        _meta: security("body:read"),
        inputSchema: {
          ...dateRange,
          ...pageInput,
          includeRaw: z.boolean().default(false),
        },
      },
      (input) => run("body:read", () => bodyReport(user, input)),
    );
  if (has("body:write"))
    server.registerTool(
      "log_body_measurements",
      {
        description:
          "Save weight in kg and configured body measurements in one batch. Use a distinct requestId per item and reuse it on retry.",
        _meta: security("body:write"),
        inputSchema: { items: z.array(log).min(1).max(20) },
      },
      ({ items }) =>
        write(async () => ({
          results: await itemResults(items, (item) =>
            postgresWriteReceipt(
              user,
              "body-log",
              item.requestId,
              item,
              async () => ({
                measurement:
                  item.type === "weight"
                    ? await createWeight(user, {
                        ...item,
                        booking: item.requestId,
                        rejectImportedDuplicate: true,
                      })
                    : await createBodyRow(user, {
                        ...item,
                        booking: item.requestId,
                      }),
              }),
            ),
          ),
          ...(await trends()),
        })),
    );
  if (has("body:write"))
    server.registerTool(
      "correct_body_measurements",
      {
        description:
          "Correct or delete specific weight or body readings by ID and revision. Supply just changed fields; use null time to remove it.",
        _meta: security("body:write"),
        annotations: { destructiveHint: true },
        inputSchema: { items: z.array(correction).min(1).max(20) },
      },
      ({ items }) =>
        write(async () => ({
          results: await itemResults(items, (item) =>
            postgresWriteReceipt(
              user,
              "body-correction",
              item.requestId,
              item,
              async () => {
                if (item.type === "weight") {
                  if (item.delete)
                    return deleteWeight(user, item.id, item.revision);
                  const current = (await readWeights(user)).measurements.find(
                    (row) => row.id === item.id,
                  );
                  if (!current)
                    throw new HttpError(404, "Weight measurement not found.");
                  const date = item.day ?? current.day;
                  return {
                    measurement: await updateWeight(user, item.id, {
                      ...item,
                      day: date,
                      kg: item.kg ?? current.kg,
                      time:
                        item.time === undefined
                          ? date === current.day
                            ? current.time
                            : ""
                          : item.time,
                    }),
                  };
                }
                if (item.delete)
                  return deleteBodyRow(user, item.id, item.revision);
                const current = (await readBodyRows(user)).rows.find(
                  (row) => row.id === item.id,
                );
                if (!current)
                  throw new HttpError(404, "Body measurement not found.");
                return {
                  measurement: await updateBodyRow(user, item.id, {
                    ...item,
                    day: item.day ?? current.day,
                    values: item.values ?? {},
                  }),
                };
              },
            ),
          ),
          ...(await trends()),
        })),
    );
}
