import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import { postgresConnection } from "../../shared/postgres.js";
import {
  pageInput,
  pageOf,
  readHints,
  security,
  type RunTool,
} from "./tool-contract.js";
import type { Scope } from "./oauth.js";
import {
  overview as gymOverview,
  occupancyRange,
  occupancyReadings,
} from "../occupancy/storage.js";
import { overview as digitalOverview } from "../digital-activity/analytics.js";
import { settings as digitalSettings } from "../digital-activity/store.js";

export function registerSupplementalTrackerTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  const admin = async () =>
    (
      await postgresConnection().query<{ role: string | null }>(
        'SELECT role FROM identity."user" WHERE id=$1',
        [user],
      )
    ).rows[0]?.role === "admin";
  if (has("occupancy:read")) {
    const scope = "occupancy:read";
    const read = { annotations: readHints, _meta: security(scope) };
    const studioId = z.number().int().positive();
    const range = {
      studioId,
      from: z.iso
        .date()
        .describe("Inclusive local date. A call covers at most 31 days."),
      to: z.iso.date(),
      leadMinutes: z.union([z.literal(55), z.literal(175)]).default(55),
    };
    async function history(input: {
      studioId: number;
      from: string;
      to: string;
      leadMinutes: number;
    }) {
      const days = (Date.parse(input.to) - Date.parse(input.from)) / 86_400_000;
      if (days < 0 || days >= 31)
        throw new HttpError(
          400,
          "Choose an inclusive date range of up to 31 days.",
        );
      const result = await occupancyRange(
        input.studioId,
        await admin(),
        input.from,
        input.to,
        input.leadMinutes,
        Date.now(),
      );
      if (!result) throw new HttpError(404, "Gym is unavailable.");
      return result;
    }
    server.registerTool(
      "get_gym_forecast",
      {
        ...read,
        description:
          "Current observed occupancy, forecast, recommendation and accuracy for an accessible gym.",
        inputSchema: { studioId: studioId.optional() },
      },
      (input) =>
        run(scope, async () => {
          const result = await gymOverview(
            user,
            await admin(),
            Date.now(),
            input.studioId,
          );
          if (input.studioId !== undefined && !result.studio)
            throw new HttpError(404, "Gym is unavailable.");
          return result;
        }),
    );
    server.registerTool(
      "get_gym_occupancy_history",
      {
        ...read,
        description:
          "Hourly observed occupancy, sample count and reconstructed forecasts for up to 31 days per call. Paginated hours include hours without readings, so total is not a reading count.",
        inputSchema: { ...range, ...pageInput },
      },
      (input) =>
        run(scope, async () => {
          const result = await history(input);
          return {
            studio: result.studio,
            from: input.from,
            to: input.to,
            leadMinutes: input.leadMinutes,
            modelSource: "reconstructed",
            ...pageOf(result.slots, input),
          };
        }),
    );
    server.registerTool(
      "get_gym_readings",
      {
        ...read,
        description:
          "Individual gym occupancy readings in percent, about every five minutes, for up to 14 days per call. percentages[i] of a day belongs to start + i * slotMinutes (start is UTC, days are local to the gym); null means no reading. A reading was taken at most maxDelaySeconds after its slot began. Days without readings are left out. Use get_gym_occupancy_history for hourly averages.",
        inputSchema: {
          studioId,
          from: z.iso
            .date()
            .describe("Inclusive local date. A call covers at most 14 days."),
          to: z.iso.date(),
        },
      },
      (input) =>
        run(scope, async () => {
          const days =
            (Date.parse(input.to) - Date.parse(input.from)) / 86_400_000;
          if (days < 0 || days >= 14)
            throw new HttpError(
              400,
              "Choose an inclusive date range of up to 14 days.",
            );
          const result = await occupancyReadings(
            input.studioId,
            await admin(),
            input.from,
            input.to,
            Date.now(),
          );
          if (!result) throw new HttpError(404, "Gym is unavailable.");
          return { from: input.from, to: input.to, ...result };
        }),
    );
    server.registerTool(
      "get_gym_model_evaluation",
      {
        ...read,
        description:
          "Compare reconstructed model errors and actual archived model-version scores; these are distinct.",
        inputSchema: range,
      },
      (input) =>
        run(scope, async () => {
          const result = await history(input);
          const errors = result.slots.flatMap((slot) =>
            slot.error === null ? [] : [slot.error],
          );
          const n = errors.length;
          return {
            studio: result.studio,
            from: input.from,
            to: input.to,
            leadMinutes: input.leadMinutes,
            reconstructed: {
              count: n,
              mae: n ? errors.reduce((a, e) => a + Math.abs(e), 0) / n : null,
              rmse: n
                ? Math.sqrt(errors.reduce((a, e) => a + e * e, 0) / n)
                : null,
              bias: n ? errors.reduce((a, e) => a + e, 0) / n : null,
            },
            archivedScores: result.archivedScores,
          };
        }),
    );
  }
  if (has("digital:summary")) {
    const scope = "digital:summary";
    const read = { annotations: readHints, _meta: security(scope) };
    const range = {
      from: z.iso
        .date()
        .optional()
        .describe(
          "Inclusive local date; defaults to to. A call covers at most 31 days.",
        ),
      to: z.iso
        .date()
        .optional()
        .describe("Inclusive local date; defaults to today."),
    };
    const report = async (input: { from?: string; to?: string }) =>
      digitalOverview(user, input, (await digitalSettings(user)).timezone);
    server.registerTool(
      "get_digital_activity",
      {
        ...read,
        description:
          "AFK-aware aggregate digital activity, coverage and daily time in milliseconds. unique is confirmed; estimatedUnique includes bounded inferred activity. inferredDeviceTime is a subset of unknown. Excludes raw timelines.",
        inputSchema: range,
      },
      (input) =>
        run(scope, async () => {
          const {
            from,
            to,
            timezone,
            unique,
            estimatedUnique,
            inferredDeviceTime,
            foregroundDeviceTime,
            uncertainty,
            deviceTime,
            afk,
            unknown,
            sessions,
            switches,
            daily,
            hasObservations,
          } = await report(input);
          return {
            from,
            to,
            timezone,
            unique,
            estimatedUnique,
            inferredDeviceTime,
            foregroundDeviceTime,
            uncertainty,
            deviceTime,
            afk,
            unknown,
            sessions,
            switches,
            daily,
            hasObservations,
          };
        }),
    );
    server.registerTool(
      "get_digital_activity_breakdown",
      {
        ...read,
        description:
          "Paginated application, domain or category time in milliseconds. Choose confirmed (default), inferred (uncertain subset) or foreground (apps only, includes AFK). Not raw events.",
        inputSchema: {
          ...range,
          groupBy: z
            .enum(["apps", "domains", "categories"])
            .default("categories"),
          basis: z
            .enum(["confirmed", "inferred", "foreground"])
            .default("confirmed"),
          ...pageInput,
        },
      },
      (input) =>
        run(scope, async () => {
          const data = await report({ from: input.from, to: input.to });
          if (input.basis === "foreground" && input.groupBy !== "apps")
            throw new HttpError(
              400,
              "Foreground rankings are available for apps only.",
            );
          const rankings =
            input.basis === "foreground"
              ? data.foregroundApps
              : input.basis === "inferred"
                ? {
                    apps: data.inferredApps,
                    domains: data.inferredDomains,
                    categories: data.inferredCategories,
                  }[input.groupBy]
                : data[input.groupBy];
          return {
            from: data.from,
            to: data.to,
            timezone: data.timezone,
            groupBy: input.groupBy,
            basis: input.basis,
            hasObservations: data.hasObservations,
            ...pageOf(rankings, input),
          };
        }),
    );
  }
}
