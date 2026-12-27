import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { withAccountWrite } from "../identity/account-deletion.js";
import type { Scope } from "../integrations/oauth.js";
import {
  day,
  readHints,
  security,
  type RunTool,
} from "../integrations/tool-contract.js";
import {
  sleepAverages,
  sleepNightInput,
  sleepSignalKinds,
} from "./sleep-model.js";
import {
  recentNights,
  saveSleepNight,
  sleepHistoryNights,
  sleepOverview,
} from "./sleep-store.js";

const time = z.string().describe("Local time (HH:MM).");
const minutes = z.number().int();
const quality = z.number().int().min(1).max(5).nullable();

export function registerSleepTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  if (has("activity:read"))
    server.registerTool(
      "get_sleep",
      {
        description:
          "Read recent nights, newest first, with local bedtime, wake-up time, duration and quality (1 very poor to 5 very good). A night belongs to the date of its wake-up. confirmed holds times the user has checked; estimate is only inferred from iPhone use and must be presented as unconfirmed, with null for an unknown side. Nights without any record are omitted and are not zero sleep. averages use confirmed nights only. For longer ranges use query_metrics with sleep.duration or sleep.quality.",
        inputSchema: {
          nights: z
            .number()
            .int()
            .min(1)
            .max(sleepHistoryNights)
            .default(recentNights)
            .describe("Nights to cover, ending with last night."),
        },
        outputSchema: {
          timezone: z.string(),
          today: day,
          averages: z.object({
            confirmedNights: z.number().int(),
            minutes: z.number().nullable(),
            bedtime: time.nullable(),
            wake: time.nullable(),
            quality: z.number().nullable(),
          }),
          lastSignal: z
            .object({ at: z.string(), kind: z.enum(sleepSignalKinds) })
            .nullable(),
          nights: z.array(
            z.object({
              day,
              confirmed: z
                .object({ bedtime: time, wake: time, minutes, quality })
                .nullable(),
              estimate: z
                .object({
                  bedtime: time.nullable(),
                  wake: time.nullable(),
                  minutes: minutes.nullable(),
                })
                .nullable(),
            }),
          ),
        },
        annotations: readHints,
        _meta: security("activity:read"),
      },
      (input) =>
        run("activity:read", async () => {
          const overview = await sleepOverview(user, Date.now(), input.nights);
          return {
            timezone: overview.timezone,
            today: overview.day,
            averages: sleepAverages(
              overview.nights.flatMap((night) => night.confirmed ?? []),
            ),
            lastSignal: overview.lastSignal,
            nights: overview.nights,
          };
        }),
    );
  if (has("sleep:write"))
    server.registerTool(
      "confirm_sleep",
      {
        description:
          "Confirm, correct or add one of the last 90 nights. Only use times the user stated or explicitly accepted; never confirm an estimate on your own. Read get_sleep first when it is available. Times are local HH:MM in the account timezone; a bedtime later than the wake-up time belongs to the evening before. Replaces already confirmed times. Omit quality to keep a saved rating, or send null to clear it.",
        inputSchema: {
          day: day.describe("Date of the wake-up (YYYY-MM-DD)."),
          bedtime: sleepNightInput.shape.bedtime.describe(
            "Local time (HH:MM).",
          ),
          wake: sleepNightInput.shape.wake.describe("Local time (HH:MM)."),
          quality: sleepNightInput.shape.quality
            .optional()
            .describe("1 very poor to 5 very good."),
        },
        outputSchema: { day, bedtime: time, wake: time, minutes, quality },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        _meta: security("sleep:write"),
      },
      ({ day, ...night }) =>
        run("sleep:write", () =>
          withAccountWrite(user, async () => ({
            ...night,
            ...(await saveSleepNight(user, day, night)),
          })),
        ),
    );
}
