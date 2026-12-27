import { z } from "zod";
import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import type { Scope } from "../integrations/oauth.js";
import {
  pageInput,
  pageOf,
  readHints,
  security,
  type RunTool,
  withInboxPolicy,
} from "../integrations/tool-contract.js";
import { MAX_RULES, RULE_BATCH, ruleBatchSchema } from "./model.js";
import { rules, upsertRules, deleteRules, renameCategory } from "./store.js";

export function registerDigitalActivityRuleTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  const write = "digital:settings";
  const read = has("digital:summary") ? "digital:summary" : write;
  type Rules = Awaited<ReturnType<typeof rules>>;
  const categories = (items: Rules) =>
    [
      ...new Set([
        "Browser",
        "Development",
        "Uncategorized",
        ...items.map((rule) => rule.category),
      ]),
    ].sort();
  const result = (items: Rules) => ({
    rules: items,
    categories: categories(items),
  });
  if (has(read)) {
    server.registerTool(
      "list_digital_activity_rules",
      {
        description:
          "List ordered categorization rules and available category labels. Exact app or domain rules win over domain suffix rules; first matching rule within each group wins. Categories are created by assigning a label to a rule. Paginated: total counts matching rules and nextOffset is null on the last page. Optionally filter by exact category label.",
        inputSchema: {
          ...pageInput,
          limit: pageInput.limit.default(100),
          category: z.string().trim().min(1).max(50).optional(),
        },
        annotations: readHints,
        _meta: security(read),
      },
      (p) =>
        run(read, async () => {
          const all = await rules(user);
          const { items, ...page } = pageOf(
            p.category ? all.filter((r) => r.category === p.category) : all,
            p,
          );
          return { rules: items, categories: categories(all), ...page };
        }),
    );
  }
  if (has(write)) {
    server.registerTool(
      "delete_digital_activity_rules",
      {
        description:
          "Remove only the specified rule keys. Raw observations are preserved; other rule order is unchanged.",
        inputSchema: {
          rules: z
            .array(
              z.strictObject({
                kind: z.enum(["app", "domain", "domain_suffix"]),
                pattern: z.string().trim().min(1).max(253),
              }),
            )
            .min(1)
            .max(RULE_BATCH),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        _meta: withInboxPolicy(security(write), { accountLock: true }),
      },
      (p) => run(write, async () => result(await deleteRules(user, p.rules))),
    );
    server.registerTool(
      "rename_digital_activity_category",
      {
        description:
          "Rename an exact user-defined category label in all matching rules; built-in fallback categories are unchanged.",
        inputSchema: {
          from: z.string().trim().min(1).max(50),
          to: z.string().trim().min(1).max(50),
        },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        _meta: withInboxPolicy(security(write), { accountLock: true }),
      },
      (p) =>
        run(write, async () =>
          result(await renameCategory(user, p.from, p.to)),
        ),
    );
    server.registerTool(
      "upsert_digital_activity_rules",
      {
        description: `Create or update up to ${RULE_BATCH} categorization rules in one atomic batch. Category names are free text. Rules match by kind and pattern (app names case-insensitive, optional .exe). Supplied rules are moved to the front in input order; unrelated rules are preserved. Exact app/domain matches precede domain suffix matches. Changes apply to existing history without altering raw observations. Returns only the supplied rules, the total rule count and all category labels. Rejects duplicate keys or a total above ${MAX_RULES} rules.`,
        inputSchema: { rules: ruleBatchSchema },
        annotations: {
          readOnlyHint: false,
          destructiveHint: false,
          idempotentHint: true,
          openWorldHint: false,
        },
        _meta: withInboxPolicy(security(write), { accountLock: true }),
      },
      (input) =>
        run(write, async () => {
          const all = await upsertRules(user, input.rules);
          // Supplied rules are always stored first, in input order.
          return {
            rules: all.slice(0, input.rules.length),
            total: all.length,
            categories: categories(all),
          };
        }),
    );
  }
}
