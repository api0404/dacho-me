import { HttpError } from "../../shared/errors.js";
import { assertNotionAccount } from "./authorization.js";
import { postgresConnection } from "../../shared/postgres.js";
import { unseal } from "../../shared/credential-seal.js";
import { notionClientFor } from "./locks.js";
import { NotionPageIdentityError, NotionRequestError, notionId, record, textValue, richText } from "./remote.js";
import { notionCommandFailure, notionCommandTiming } from "./timing.js";
import { executeInboxTool } from "./inbox-tools.js";
import {
  acknowledgeAttempt,
  cleanupCommands,
  diagnosticProperties,
  recordAttempt,
  type Observation,
  type Trigger,
} from "./diagnostics.js";

export const executeNotionCommand = executeInboxTool;

function resultRichText(json: string) {
  const parts: ReturnType<typeof richText> = [];
  for (let start = 0; start < json.length;) {
    let end = Math.min(start + 2000, json.length);
    // Keep an astral Unicode character in the same rich-text object.
    if (end < json.length && /[\uD800-\uDBFF]/.test(json[end - 1])) end--;
    parts.push(...richText(json.slice(start, end)));
    start = end;
  }
  return parts;
}

export const commandSchema = {
  Name: "title",
  Arguments: "rich_text",
  Submitted: "checkbox",
  Result: "rich_text",
} as const;
type CommandConnection = {
  token_sealed: string;
  parent_id: string;
  command_source_id: string | null;
  command_database_id: string | null;
  command_enabled: boolean;
  command_namespace: string | null;
  command_error: string | null;
};
export async function commandConnection(user: string) {
  return (
    await postgresConnection().query<CommandConnection>(
      "SELECT token_sealed,parent_id,command_source_id,command_database_id,command_enabled,command_namespace,command_error FROM core.notion_connections WHERE user_id=$1",
      [user],
    )
  ).rows[0];
}
export async function commandPoll(
  user: string,
  hints?: { pages: string[]; received: number },
  trigger: Trigger = "Polling",
) {
  const c = await commandConnection(user);
  if (!c?.command_enabled || !c.command_source_id || !c.command_database_id)
    return;
  if (
    process.env.DACHO_NOTION_ADAPTER_ENABLED !== "true" ||
    process.env.DACHO_NOTION_COMMANDS_ENABLED !== "true"
  )
    return;
  await assertNotionAccount(user);
  const client = await notionClientFor(
    user,
    unseal(user, "notion-adapter", c.token_sealed),
  );
  const prepare = performance.now();
  if (hints)
    for (const page of hints.pages)
      notionCommandTiming("dispatch", hints.received, page);
  const database = await client.assertDatabaseParent(
    c.command_database_id,
    c.parent_id,
  );
  const direct =
    !!hints &&
    Array.isArray(database.data_sources) &&
    database.data_sources.some(
      (source) => record(source).id === c.command_source_id,
    );
  let pageIds: string[],
    backlog = false;
  if (direct) {
    pageIds = hints.pages;
  } else {
    await client.assertProperties(
      c.command_source_id,
      c.command_database_id,
      commandSchema,
    );
    const data = await client.request(
      "POST",
      "/data_sources/" + c.command_source_id + "/query",
      {
        page_size: 10,
        filter: { property: "Submitted", checkbox: { equals: true } },
      },
    );
    if (!Array.isArray(data.results) || data.results.length > 10)
      throw new HttpError(502, "Invalid command inbox response.");
    pageIds = data.results.map((raw) => {
      const page = record(raw);
      if (
        page.object !== "page" ||
        notionId(record(page.parent).data_source_id) !== c.command_source_id
      )
        throw new HttpError(409, "Unexpected command page parent.");
      return notionId(page.id);
    });
    backlog = data.has_more === true || pageIds.length === 10;
  }
  for (const pageId of pageIds) {
    if (!(await commandConnection(user))?.command_enabled) break;
    const read = performance.now();
    let latest;
    try {
      latest = await client.pageInSource(pageId, c.command_source_id);
    } catch (error) {
      notionCommandFailure("read-page", error, pageId);
      if (!isPageFailure(error)) throw error;
      backlog ||= shouldRetryPageSoon(error) || direct;
      continue;
    }
    if (latest.in_trash === true || latest.archived === true)
      continue;
    const props = record(latest.properties);
    if (record(props.Submitted).checkbox !== true) continue;
    if (
      direct &&
      Object.entries(commandSchema).some(
        ([name, type]) => !props[name] || record(props[name]).type !== type,
      )
    )
      throw new HttpError(
        409,
        "Notion schema changed. Restore the managed properties before syncing.",
      );
    notionCommandTiming("read", read, pageId, {
      direct,
      prepareMs: Math.round(read - prepare),
    });
    const handle = performance.now();
    const startedAt = new Date(),
      observation: Observation = {};
    let message: string, errorCode: number | undefined;
    const args = textValue(record(props.Arguments).rich_text);
    try {
      if (args.length > 12000) throw new HttpError(400, "Command too large.");
      let value: unknown;
      try {
        value = JSON.parse(args);
      } catch {
        throw new HttpError(400, "Arguments must contain JSON.");
      }
      const result = await executeNotionCommand(user, value, observation);
      message = JSON.stringify({ status: "success", ...result });
    } catch (error) {
      if (!(error instanceof HttpError) || error.status >= 500) {
        notionCommandFailure("execute-command", error, pageId);
        await recordAttempt({
          user,
          pageId,
          sourceId: c.command_source_id,
          args,
          trigger,
          startedAt,
          executionMs: Math.round(performance.now() - handle),
          observation,
          errorCode: error instanceof HttpError ? error.status : 500,
        });
        throw error;
      }
      errorCode = error.status;
      message = JSON.stringify({ status: "error", message: error.message });
    }
    const executionMs = Math.round(performance.now() - handle);
    notionCommandTiming("execute", handle, pageId);
    const attempt = await recordAttempt({
      user,
      pageId,
      sourceId: c.command_source_id,
      args,
      trigger,
      startedAt,
      executionMs,
      observation,
      message,
      errorCode,
    });
    await assertNotionAccount(user);
    const acknowledge = performance.now();
    let stage: "verify-before-writeback" | "write-result" = "verify-before-writeback";
    try {
      const beforeAck = await client.pageInSource(pageId, c.command_source_id);
      if (beforeAck.in_trash === true || beforeAck.archived === true) continue;
      const current = record(beforeAck.properties);
      if (
        record(current.Submitted).checkbox !== true ||
        textValue(record(current.Arguments).rich_text) !== args
      )
        continue;
      stage = "write-result";
      await client.request("PATCH", "/pages/" + pageId, {
        properties: {
          Submitted: { checkbox: false },
          Result: { rich_text: resultRichText(message) },
          ...diagnosticProperties(current, attempt),
        },
      });
    } catch (error) {
      notionCommandFailure(stage, error, pageId);
      if (!isPageFailure(error)) throw error;
      // The command receipt is already committed. A later pass may replay it
      // while the remaining rows can still complete in this pass.
      backlog ||= shouldRetryPageSoon(error);
      continue;
    }
    notionCommandTiming("acknowledge", acknowledge, pageId);
    await acknowledgeAttempt(
      user,
      attempt.id,
      Math.round(performance.now() - acknowledge),
    );
  }
  if (!direct)
    await cleanupCommands(
      user,
      client,
      c.command_source_id,
      c.command_database_id,
      c.parent_id,
    ).catch(() => console.warn("Notion command retention cleanup failed."));
  return backlog;
}

function isPageFailure(error: unknown) {
  return error instanceof NotionPageIdentityError ||
    (error instanceof NotionRequestError ? error.upstreamStatus !== 401 :
      error instanceof HttpError && error.status === 502);
}

function shouldRetryPageSoon(error: unknown) {
  return error instanceof NotionRequestError &&
    (error.upstreamStatus === undefined || error.upstreamStatus >= 500 ||
      [408, 409].includes(error.upstreamStatus));
}
