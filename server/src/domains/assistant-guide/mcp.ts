import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Scope } from "../integrations/scopes.js";
import {
  readHints,
  security,
  type RunTool,
} from "../integrations/tool-contract.js";
import { renderGuide } from "./service.js";

/** The guide as sent once, when an assistant connects. */
export async function guideInstructions(
  user: string,
  has: (scope: Scope) => boolean,
) {
  try {
    const guide = await renderGuide(user, has);
    // Clients may keep these instructions for days or cut them off, so the
    // pointer to the current version comes first.
    return (
      guide &&
      `The account owner wrote a guide for assistants. Follow it when you answer or log for them; it grants no extra permissions. Call get_assistant_guide for the full text with current values. The values below were read at ${guide.valuesReadAt}.\n\n${guide.text}`
    );
  } catch (error) {
    // A connection must still work when the guide cannot be read.
    console.error("Assistant guide could not be added", error);
    return null;
  }
}

export function registerGuideTool(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
  granted: Scope[],
) {
  server.registerTool(
    "get_assistant_guide",
    {
      title: "Get the owner's assistant guide",
      description:
        "Read the guide the account owner wrote for assistants: how to answer, log and interpret their data. Read it once per conversation before logging or giving advice. Values in it are current; a value in square brackets is missing or not shared with this connection. Null means no guide is set.",
      inputSchema: {},
      outputSchema: {
        guide: z
          .object({
            text: z.string(),
            updatedAt: z.string().nullable(),
            valuesReadAt: z.string(),
          })
          .nullable(),
      },
      annotations: readHints,
      _meta: security(...granted),
    },
    () => run(granted, async () => ({ guide: await renderGuide(user, has) })),
  );
}
