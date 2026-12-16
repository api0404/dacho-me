# Settings and integrations

Settings is the account-level entry point. The typed client registry in `client/src/shared/settings.ts` defines navigation, titles, module visibility, destinations and integration parents. Existing `/more?settings=...` routes remain supported, including Notion OAuth callbacks. File API-key bookmarks resolve to `api-access`.

- Account: profile, calendar time zone and security share one page. Legacy profile, general and security URLs resolve to the Account page. Appearance remains separate and device-local (theme, accent, density and surface style).
- Tracking: nutrition, body, activity, Places, Digital Activity and Journal. The last three link to their existing authoritative module settings; no duplicate forms or device flows are introduced.
- Integrations: Boostcamp, Apple Health, Skiline, location devices, ActivityWatch/Windows client, Notion, MCP and file uploads. Connection details use the existing provider components or device-management routes.
- Data & privacy: account export and deletion, tracker exports. Source-specific retention and deletion remain in their authoritative modules.

The GYMPOD/MySports provider is administrator-managed. Personal gym display preferences stay in Activity. Module grants filter navigation; server authorization remains authoritative.
