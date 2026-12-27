import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import { HttpError } from "../../shared/errors.js";
import type { Scope } from "./oauth.js";
import {
  inboxPolicy,
  type InboxPolicy,
  type RunTool,
} from "./tool-contract.js";
import { registerTrackerToolset } from "./tracker-toolset.js";

type RegisteredSchema = Record<string, z.ZodType> | z.ZodType;
const objectSchema = (schema?: RegisteredSchema) =>
  schema instanceof z.ZodType ? schema : z.object(schema ?? {});
export type RegisteredTrackerTool = {
  description: string;
  schema: z.ZodType;
  readOnly: boolean;
  scopes: Scope[];
  inbox: InboxPolicy;
  invoke: (input: unknown) => Promise<unknown>;
};

export function captureTrackerTools(
  user: string,
  permitted: (scope: Scope) => boolean,
  accept: (
    name: string,
    readOnly: boolean,
    scopes: Scope[],
    localOnly: boolean,
  ) => boolean = () => true,
) {
  const tools = new Map<string, RegisteredTrackerTool>();
  const run: RunTool = async (required, operation) => {
    const scopes = Array.isArray(required) ? required : [required];
    if (!scopes.some(permitted))
      throw new HttpError(
        403,
        "The required module or consent is not enabled.",
      );
    const result = await operation();
    return { structuredContent: result, content: [] };
  };

  // Capture the existing SDK registrations rather than duplicate their Zod
  // schemas, closures, domain calls, filters, or pagination. This narrowly
  // typed adapter is intentionally not an MCP server or arbitrary dispatcher.
  const registrar = {
    registerTool(
      name: string,
      config: {
        description?: string;
        inputSchema?: RegisteredSchema;
        outputSchema?: RegisteredSchema;
        annotations?: {
          readOnlyHint?: boolean;
          openWorldHint?: boolean;
          destructiveHint?: boolean;
        };
        _meta?: { securitySchemes?: { type: string; scopes?: Scope[] }[] };
      },
      callback: (
        input: unknown,
      ) => Promise<{ structuredContent?: unknown; isError?: boolean }>,
    ) {
      const scopes = [
        ...new Set(
          (config._meta?.securitySchemes ?? []).flatMap((s) =>
            s.type === "oauth2" ? (s.scopes ?? []) : [],
          ),
        ),
      ];
      if (
        !accept(
          name,
          config.annotations?.readOnlyHint === true,
          scopes,
          config.annotations?.openWorldHint === false &&
            config.annotations?.destructiveHint === false,
        )
      )
        return;
      if (tools.has(name)) throw new Error("Duplicate tracker tool: " + name);
      // The SDK wraps raw registration shapes in a Zod object.
      const schema = objectSchema(config.inputSchema);
      const output = config.outputSchema && objectSchema(config.outputSchema);
      tools.set(name, {
        description: config.description ?? name,
        schema,
        readOnly: config.annotations?.readOnlyHint === true,
        scopes,
        inbox: inboxPolicy(config._meta),
        invoke: async (input) => {
          const response = await callback(input);
          if (response.isError || response.structuredContent === undefined)
            throw new HttpError(
              502,
              "The tool did not return structured data.",
            );
          if (
            output &&
            !(await output.safeParseAsync(response.structuredContent)).success
          )
            throw new HttpError(
              502,
              "The tool returned invalid structured data.",
            );
          return response.structuredContent;
        },
      });
    },
  } as unknown as McpServer;
  registerTrackerToolset(registrar, user, run, permitted);
  return tools;
}
