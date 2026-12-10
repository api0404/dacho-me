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
- A successful HTTP 204 acknowledges a persisted wake-up flag, not a completed command. Wake-ups coalesce; events arriving during processing remain pending. The scheduler starts immediately when idle, otherwise checks within its normal 20-second cadence when available. Rate limits and existing locks can delay processing.
- Ten-minute fallback for the configured source, startup reconciliation, normal one-minute polling elsewhere, and 20-second continuation for full batches. Existing error backoff remains active.
- Acknowledgement property changes can cause one redundant empty query; empty queries make no Notion mutations, so they cannot create a write loop. No webhook payload is executed directly.
- A lost webhook, downtime, unsupported payload or temporary setup failure cannot disable fallback polling. The signing token and source are server-configured; this is not yet a multi-tenant subscription management UI.

Reference: https://developers.notion.com/reference/webhooks and https://developers.notion.com/reference/webhooks-events-delivery
