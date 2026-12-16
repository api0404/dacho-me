# Notion OAuth onboarding

OAuth is optional and does not change PostgreSQL authority, the tool registry, or the private Command Inbox protocol. Existing internal-token connections continue to work. A new OAuth connection uses the duplicated template as its private parent; a connected account may upgrade or reconnect by selecting its existing parent, retaining its command database, source, permission revision and receipts.

## One-time integration setup

1. In the [Notion Developer Portal](https://app.notion.com/developers), create an **OAuth integration** with installation scope **Any workspace** (or selected workspaces for a restricted pilot). No marketplace listing is required. Enable Read, Insert and Update content; request no additional user capabilities unless needed.
2. Create an entirely empty, public, duplicable Notion page named **dacho.me**. Never publish your existing private tracking parent, guide, inbox, receipts or personal data. Add the public page URL as the optional Notion template in the OAuth integration configuration.
3. Register this exact redirect URI: `https://app.dacho.me/api/notion-adapter/oauth/callback`.
4. Deploy the tested release (migration 0034). Install the updated `infra/nginx/app.dacho.me.conf` into the existing active app virtual-host configuration, preserving site-specific TLS/Cloudflare settings. Check with `sudo nginx -t` and reload. The callback location disables access logging because the query contains an authorization code. Avoid logging query strings at other proxy layers too.
5. In the protected production environment (normally `/etc/dacho-me.env`), set:

   ```dotenv
   DACHO_NOTION_ADAPTER_ENABLED=true
   DACHO_NOTION_COMMANDS_ENABLED=true
   DACHO_NOTION_OAUTH_CLIENT_ID=<OAuth client ID>
   DACHO_NOTION_OAUTH_CLIENT_SECRET=<OAuth client secret>
   DACHO_NOTION_OAUTH_REDIRECT_URI=https://app.dacho.me/api/notion-adapter/oauth/callback
   ```

   Never commit these credentials or pass them in shell arguments. Restart `dacho-me.service`. OAuth remains unavailable until both credentials are configured. The redirect must exactly match the registered HTTPS callback.

## Shared webhook (optional, recommended)

The existing manual integration's webhook and environment stay unchanged.

1. Set `DACHO_NOTION_OAUTH_WEBHOOK_SETUP=true` temporarily, without an OAuth webhook token, and restart the service.
2. In the OAuth integration's Webhooks tab, create a subscription to `https://app.dacho.me/api/webhooks/notion/oauth`. Subscribe to `page.created`, `page.properties_updated`, and `data_source.content_updated`. Use a data-source-aware API version.
3. Privately read `/var/lib/dacho-me/notion-oauth-webhook-verification` (0600) on the VPS and paste its value into the Notion verification dialog. If an earlier verification file exists, remove it before requesting a fresh token. Never share the token.
4. Save the verified value as `DACHO_NOTION_OAUTH_WEBHOOK_TOKEN` in the protected service environment. Remove the setup flag and verification file; restart. Cloudflare must allow the endpoint without an interactive challenge.

A signed event only wakes an enabled inbox with the exact stored workspace and source/database identity, and when Notion provides accessible bots, the bound bot must match. Canonical page identity, permissions and receipts are still checked by the existing worker. OAuth inboxes retain the normal one-minute fallback polling even after webhook setup. No per-user VPS changes are needed.

## New account

Open Settings → Integrations → Notion, optionally authorize the private Command Inbox, and choose **Connect Notion**. In Notion choose **Duplicate template**, in a private destination. The OAuth response contains the duplicated page ID; no ID or key is copied manually. The guide and consented inbox are provisioned using the existing helpers. If provisioning cannot be confirmed, the connection is retained and the settings page exposes the existing guide/repair controls. Choosing existing pages instead of the template for a new connection is not supported in this initial flow; retry with the template or use manual connection.

Connect the user's own Notion workspace to their ChatGPT Notion connector separately. Ask the assistant to find the START HERE guide and run a harmless `describe_tools` command with a fresh request ID. Confirm the result before attempting writes.

## Existing account

Settings → Notion → Advanced → **Switch to OAuth** (or Reconnect Notion). In Notion choose **Select pages** and authorize the existing private parent, not the public template. The backend verifies the stored parent and current inbox schema using the new token before replacing credentials. Do not disconnect the manual integration first. Existing command permissions remain unchanged. After a successful live test, remove the old integration's access in Notion if it is no longer needed. Do not remove the old integration before verifying OAuth.

## Security and verification

- Authorization state is hashed, expires after ten minutes, binds the browser session and account, and is consumed exactly once. A changed connection invalidates the attempt.
- Access and refresh tokens are sealed with account-specific authenticated encryption. Both rotate together after an explicit upstream 401, under the existing Notion lock; ambiguous write failures are not retried. A failed refresh requires reconnecting. Never expose tokens to the browser or assistant.
- Disconnect attempts remote token revocation, then removes the local connection even if Notion is unavailable. The UI warns on failed revocation; remove the remote connection in Notion manually. Remote pages and historic results remain.
- The manual and OAuth webhook paths use separate verification secrets. Never share a private inbox; anyone who can edit it can issue commands under its enabled permissions.
- Test authorization, cancellation, account/session isolation, refresh rotation, reconnect, signed webhook routing and revocation in CI. The live acceptance requires two independent Notion workspaces, including a real template duplication, a harmless command, and verification of the signed webhook. The mock-backed tests do not establish that the real integration is configured or deployed.

Notion documentation: https://developers.notion.com/docs/authorization and https://developers.notion.com/reference/webhooks.
