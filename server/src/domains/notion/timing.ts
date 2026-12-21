import { createHash } from "node:crypto";
import pg from "pg";
import { HttpError } from "../../shared/errors.js";
import {
  NotionPageIdentityError,
  NotionRequestError,
  NotionThrottle,
} from "./remote.js";

function pageTrace(page?: string) {
  return page
    ? createHash("sha256").update(page).digest("hex").slice(0, 12)
    : undefined;
}

export function notionCommandFailure(
  stage:
    | "read-page"
    | "execute-command"
    | "verify-before-writeback"
    | "write-result"
    | "poll"
    | "scheduler",
  error: unknown,
  page?: string,
) {
  const reason =
    error instanceof NotionThrottle
      ? "rate_limited"
      : error instanceof NotionRequestError
        ? error.reason
        : error instanceof NotionPageIdentityError
          ? "page_identity_changed"
          : error instanceof HttpError
            ? "local_http_error"
            : "internal_error";
  console.warn(
    JSON.stringify({
      component: "notion-command",
      event: "failure",
      stage,
      trace: pageTrace(page),
      reason,
      status: error instanceof HttpError ? error.status : undefined,
      upstreamStatus:
        error instanceof NotionRequestError ? error.upstreamStatus : undefined,
      retryAfterSeconds:
        error instanceof NotionThrottle ? error.retryAfterSeconds : undefined,
      sqlState:
        error instanceof pg.DatabaseError &&
        /^[0-9A-Z]{5}$/.test(error.code ?? "")
          ? error.code
          : undefined,
    }),
  );
}

export function notionCommandTiming(
  stage: string,
  start: number,
  page?: string,
  details?: Record<string, number | boolean>,
) {
  if (process.env.DACHO_NOTION_COMMAND_TIMING !== "true") return;
  console.info(
    JSON.stringify({
      component: "notion-command",
      stage,
      at: Date.now(),
      ms: Math.round(performance.now() - start),
      trace: pageTrace(page),
      ...details,
    }),
  );
}
