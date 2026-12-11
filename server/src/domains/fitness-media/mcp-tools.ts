import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { withAccountWrite } from "../identity/account-deletion.js";
import type { Scope } from "../integrations/oauth.js";
import { security, type RunTool } from "../integrations/tool-contract.js";
import { postgresWriteReceipt } from "../integrations/postgres-receipt.js";
import { createInput, filters, resourceId, updateInput } from "./contracts.js";
import { authorizeMedia } from "./file-policy.js";
import { trainingTargets } from "./references.js";
import { createMedia, listMedia, updateMedia } from "./service.js";

export function registerFitnessMediaTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  if (has("files:read") && has("training:read"))
    server.registerTool(
      "list_training_media_targets",
      {
        title: "Find workout links for media",
        description:
          "Find account-scoped workout, exercise, and set references for filtering or attaching training media. Use workoutId from training tools to narrow the results.",
        inputSchema: {
          workoutId: z.string().min(1).max(500).optional(),
          limit: z.number().int().min(1).max(20).default(5),
          offset: z.number().int().min(0).max(1_000_000).default(0),
        },
        annotations: { readOnlyHint: true, openWorldHint: false },
        _meta: security("training:read"),
      },
      ({ workoutId, limit, offset }) =>
        run("training:read", async () => {
          await authorizeMedia(user, "training");
          return trainingTargets(user, workoutId, limit, offset);
        }),
    );
  for (const area of ["body", "training"] as const) {
    const read = `${area}:read` as const;
    const write = `${area}:media-write` as const;
    if (has("files:read") && has(read))
      server.registerTool(
        `list_${area}_media`,
        {
          title:
            area === "body"
              ? "Find progress photos"
              : "Find training recordings and analyses",
          description:
            "Read fitness media metadata and linked tracker records. Filter by association ID, date, or parent recording. Results contain Library file IDs and no binary content or private delivery URLs.",
          inputSchema: {
            ...filters.shape,
            limit: z.number().int().min(1).max(48).default(24),
            offset: z.number().int().min(0).max(1_000_000).default(0),
          },
          annotations: { readOnlyHint: true, openWorldHint: false },
          _meta: security(read),
        },
        async (input) => run(read, () => listMedia(user, area, input)),
      );

    if (has("files:read") && has(read) && has(write)) {
      server.registerTool(
        `attach_${area}_media`,
        {
          title: "Attach owned Library file",
          description:
            "Create a private fitness media association for a permanent Library file you own. Pass a parentId for a recording analysis. Use a requestId to retry safely.",
          inputSchema: createInput.omit({ allowSharing: true }).shape,
          annotations: {
            readOnlyHint: false,
            destructiveHint: false,
            openWorldHint: false,
          },
          _meta: security(write),
        },
        async ({ requestId, ...input }) =>
          run(write, () =>
            withAccountWrite(user, async () => {
              await authorizeMedia(user, area);
              return requestId
                ? postgresWriteReceipt(
                    user,
                    "fitness-media-create",
                    requestId,
                    { kind: area, input },
                    () => createMedia(user, area, input),
                  )
                : createMedia(user, area, input);
            }),
          ),
      );
      server.registerTool(
        `update_${area}_media`,
        {
          title: "Edit fitness media metadata",
          description:
            "Update capture date, perspective, notes, or tracker links. Send null to clear a link or optional field. Photo sharing is managed in the browser.",
          inputSchema: updateInput
            .omit({ allowSharing: true })
            .extend({ id: resourceId }).shape,
          annotations: {
            readOnlyHint: false,
            destructiveHint: false,
            openWorldHint: false,
          },
          _meta: security(write),
        },
        async ({ id, ...input }) =>
          run(write, () =>
            withAccountWrite(user, () => updateMedia(user, area, id, input)),
          ),
      );
    }
  }
}
