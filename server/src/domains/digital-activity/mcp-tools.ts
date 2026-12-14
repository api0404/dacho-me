import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Scope } from "../integrations/oauth.js";
import { readHints, security, type RunTool } from "../integrations/tool-contract.js";
import { rulesSchema } from "./model.js";
import { rules, upsertRules } from "./store.js";

export function registerDigitalActivityRuleTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  const write = "digital:settings";
  const read = has("digital:summary") ? "digital:summary" : write;
  const result = (items: Awaited<ReturnType<typeof rules>>) => ({
    rules: items,
    categories: [...new Set(["Browser", "Development", "Uncategorized", ...items.map((rule) => rule.category)])].sort(),
  });
  if (has(read)) {
    server.registerTool(
      "list_digital_activity_rules",
      {
        description: "List ordered categorization rules and available category labels. Exact app or domain rules win over domain suffix rules; first matching rule within each group wins. Categories are created by assigning a label to a rule.",
        inputSchema: {},
        annotations: readHints,
        _meta: security(read),
      },
      () => run(read, async () => result(await rules(user))),
    );
  }
  if (has(write)) {
    server.registerTool(
      "upsert_digital_activity_rules",
      {
        description: "Create or update up to 100 categorization rules in one atomic batch. Category names are free text. Rules match by kind and pattern (app names case-insensitive, optional .exe). Supplied rules are moved to the front in input order; unrelated rules are preserved. Exact app/domain matches precede domain suffix matches. Changes apply to existing history without altering raw observations. Rejects duplicate keys or a total above 100 rules.",
        inputSchema: { rules: rulesSchema.min(1) },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        _meta: security(write),
      },
      (input) => run(write, async () => result(await upsertRules(user, input.rules))),
    );
  }
}
