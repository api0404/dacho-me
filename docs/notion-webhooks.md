# Notion Command Inbox webhooks

Optional server-side acceleration for one explicitly configured Command Inbox per deployment. PostgreSQL remains authoritative; the signed Notion event only requests a poll of the existing inbox. All existing schema/parent checks, module grants, locks, request receipts and API cooldowns still apply.

## Production activation

1. Deploy the release (including migration 0021). Existing accounts continue polling every minute.
2. On the VPS, in the protected `/etc/dacho-me.env`, set `DACHO_NOTION_WEBHOOK_SOURCE_ID` to the canonical Notion data source UUID from the current Command Inbox (not the database ID). The existing adapter and command flags must remain enabled. Temporarily set `DACHO_NOTION_WEBHOOK_SETUP=true`; do not set a signing token yet. Restart the service.
3. In the Notion connection that owns the dacho.me integration token, open Webhooks, create a subscription to `https://app.dacho.me/api/webhooks/notion` and subscribe to `page.created`, `page.properties_updated` and `data_source.content_updated`. Notion sends a one-time verification token.
4. Read `/var/lib/dacho-me/notion-webhook-verification` privately on the VPS (mode 0600, not logged). Paste the value into Notion's Verify dialog. If an earlier verification file exists, remove it before requesting a fresh token. The unauthenticated bootstrap does not enable command execution or automatically trust a submitted token.
5. Put the verified token into `DACHO_NOTION_WEBHOOK_TOKEN` in the protected environment file, remove the setup flag, remove the verification file, and restart the service. Never commit or paste the token into the inbox. Only the configured source uses the slower fallback; other accounts retain normal polling.
6. Submit a harmless test command and verify the actual Result receipt. Watch for signature or delivery errors in Notion's subscription UI. If verification or delivery fails, remove the signing token and restart to restore minute polling. Keep Cloudflare configured to permit the HTTPS endpoint without an interactive challenge.

## Runtime behavior

- Raw-body HMAC-SHA256 with constant-time comparison; invalid signatures receive 401. Only supported page/data-source events matching the provisioned inbox are used. Legacy database parent IDs must match the configured connection's database.
- An HTTP 204 acknowledges a durable wake-up flag. A signed page event for the configured inbox can also identify the exact row. PostgreSQL determines the account, and the worker checks the managed database parent, source, page and command properties before execution. Generic data-source events, stale hints and startup use the full inbox scan.
- In the measured production release, commands and projections have separate execution locks. The projection lane is removed in the unreleased command-only candidate; command and management locking, per-account request budgets and persisted Retry-After state remain. Events arriving during a command pass schedule an immediate follow-up.
- Ten-minute fallback for the configured source, startup reconciliation, normal one-minute polling elsewhere, and 20-second continuation for full batches or transient page failures. A failed result write leaves that row submitted and later rows still get processed. A subsequent targeted webhook preserves the scheduled retry. Write receipts make retries idempotent. Shared API rate limits still pause the account according to Retry-After.
- Acknowledgement property changes can cause one redundant page read. The worker rechecks the submitted arguments before writing Result and clears Submitted with the acknowledgement. No webhook payload is executed directly.
- A lost webhook, downtime, unsupported payload or temporary setup failure cannot disable fallback polling. The signing token and source are server-configured; this is not yet a multi-tenant subscription management UI.

## Timing instrumentation

Set `DACHO_NOTION_COMMAND_TIMING=true` to log webhook handling, command dispatch, page read, handler completion and acknowledgement timing. Logs contain durations and a hashed page correlation ID. They omit credentials, command arguments, record contents and result bodies. Connector creation and visibility must be measured by the calling client.

Failure events are logged independently of the timing flag. They include the failed stage, a sanitized reason, the Notion HTTP status and allowlisted error code when available, and a hashed correlation ID for page failures. The server omits upstream messages and payloads.

Reference: https://developers.notion.com/reference/webhooks and https://developers.notion.com/reference/webhooks-events-delivery

## Production latency measurement (2026-12-10)

Two sequential series of ten successful `log_nutrition` commands used the Notion connector to create a new page with Submitted checked, fetch the exact page, and parse Result. The client waited 350 ms between completed read attempts during each bounded test. End-to-end time starts before the creation call and ends when the connector returns a valid success receipt. P95 uses nearest rank, so P95 equals the maximum for ten samples. The test did not use a database query to poll Result.

| Measure | Before | After |
| --- | ---: | ---: |
| End-to-end median | 4.05 s | 4.16 s |
| End-to-end P95 | 24.44 s | 7.05 s |
| End-to-end maximum | 24.44 s | 7.05 s |
| Under 3 s | 3/10 | 0/10 |
| Connector create call, median | 0.75 s | 0.73 s |
| Submission start to webhook, median | 0.80 s | 1.69 s |
| Webhook to PostgreSQL entry timestamp, median | 1.35 s | 0.69 s |
| Webhook to PostgreSQL entry timestamp, maximum | 22.04 s | 1.23 s |
| Entry timestamp to Notion Result edit, median | 0.57 s | 0.59 s |
| Notion Result edit to connector visibility, median | 0.58 s | 0.84 s |

Baseline webhooks were matched by timestamp in sequential, status-only ingress logs. Optimized traces used hashed page IDs. All ten optimized commands took the direct path. Webhook handler median was 1 ms, scheduler dispatch median 4 ms (maximum 8 ms), command execution median 9.5 ms, and the final pre-acknowledgement read plus Result PATCH median 806 ms. The two latter measurement boundaries include authorization and network work as performed by the application where applicable. No read that began after Notion's reported Result edit returned the prior Submitted state. The visibility interval includes connector call duration and the test's read cadence. It cannot isolate caching from network, scheduling or Notion consistency.

The shared scheduler accounted for the former long wait. The isolated command lane removed that tail, but the end-to-end median did not improve in these two samples and the sub-three-second target was not met. The slowest optimized create call alone took 3.46 s. Notion controls event delivery, the remote reads and acknowledgement, and result visibility through its connector. New pages submitted in one operation use unaggregated page-created events. Later property edits may be aggregated by Notion. The regular PostgreSQL-backed fallback remains in place. [Notion event delivery](https://developers.notion.com/reference/webhooks-events-delivery)

All benchmark bookings and the pre-existing explicitly marked fictional coffee booking were removed through revision-checked Notion commands. PostgreSQL confirmed zero matching entries and the corresponding test pages were moved to Notion Trash. [Validated CI](https://github.com/api0404/dacho-me/actions/runs/48644890368), [production deployment](https://github.com/api0404/dacho-me/actions/runs/48646051152)
