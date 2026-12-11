import type { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { z } from "zod";
import type { Scope } from "../integrations/oauth.js";
import {
  readHints,
  security,
  type RunTool,
} from "../integrations/tool-contract.js";
import {
  entryInput,
  metricInput,
  ruleInput,
  defaultsInput,
  removeInput,
  resolveInput,
  listInput,
} from "./model.js";
import * as journal from "./store.js";
export function registerJournalTools(
  server: McpServer,
  user: string,
  run: RunTool,
  has: (scope: Scope) => boolean,
) {
  const read = "journal:read",
    write = "journal:write",
    settings = "journal:settings";
  const hints = {
    readOnlyHint: false,
    destructiveHint: false,
    idempotentHint: true,
    openWorldHint: false,
  };
  if (has(read)) {
    const meta = { annotations: readHints, _meta: security(read) };
    server.registerTool(
      "list_journal_entries",
      {
        ...meta,
        description:
          "Private user-authored reflections. Filter by day, reference or metric. Missing values are absent; never invent observations.",
        inputSchema: listInput,
      },
      (input) => run(read, () => journal.listEntries(user, input)),
    );
    server.registerTool(
      "get_journal_entry",
      {
        ...meta,
        description:
          "Read one private reflection, subjective observations and validated references.",
        inputSchema: { id: z.uuid() },
      },
      ({ id }) =>
        run(read, async () => ({ entry: await journal.getEntry(user, id) })),
    );
    server.registerTool(
      "list_journal_metrics",
      {
        ...meta,
        description:
          "List reusable subjective metric scales and contextual defaults.",
        inputSchema: {},
      },
      () => run(read, () => journal.listMetrics(user)),
    );
    server.registerTool(
      "list_journal_reminders",
      {
        ...meta,
        description: "List optional reminder rules.",
        inputSchema: {},
      },
      () => run(read, () => journal.listRules(user)),
    );
    server.registerTool(
      "list_journal_prompts",
      {
        ...meta,
        description:
          "List pending optional prompts with original subject references.",
        inputSchema: {},
      },
      () => run(read, () => journal.listPrompts(user)),
    );
  }
  if (has(write)) {
    const meta = { annotations: hints, _meta: security(write) };
    server.registerTool(
      "save_journal_entry",
      {
        ...meta,
        description:
          "Save only user-authorized text or ratings. Edit with revision. A promptId completes that original prompt atomically.",
        inputSchema: entryInput,
      },
      (input) => run(write, () => journal.saveEntry(user, input)),
    );
    server.registerTool(
      "remove_journal_entry",
      {
        ...meta,
        annotations: { ...hints, destructiveHint: true },
        description:
          "Explicitly delete a private reflection with revision and confirmation.",
        inputSchema: removeInput,
      },
      (input) => run(write, () => journal.removeEntry(user, input)),
    );
    server.registerTool(
      "resolve_journal_prompt",
      {
        ...meta,
        description:
          "Dismiss an optional prompt. To complete, save a linked entry instead.",
        inputSchema: resolveInput,
      },
      (input) => run(write, () => journal.resolvePrompt(user, input)),
    );
  }
  if (has(settings)) {
    const meta = { annotations: hints, _meta: security(settings) };
    server.registerTool(
      "save_journal_metric",
      {
        ...meta,
        description:
          "Create a reusable rating definition or rename/archive an existing one. Scale changes require a new definition.",
        inputSchema: metricInput,
      },
      (input) => run(settings, () => journal.saveMetric(user, input)),
    );
    server.registerTool(
      "save_journal_defaults",
      {
        ...meta,
        description:
          "Replace the explicit automatic/suggested metric defaults for a reference kind.",
        inputSchema: defaultsInput,
      },
      (input) => run(settings, () => journal.saveDefaults(user, input)),
    );
    server.registerTool(
      "save_journal_reminder",
      {
        ...meta,
        description:
          "Configure an optional daily, weekly, workout or nutrition-completion prompt. No empty entries are created.",
        inputSchema: ruleInput,
      },
      (input) => run(settings, () => journal.saveRule(user, input)),
    );
  }
}
