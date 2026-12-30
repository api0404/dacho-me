# Settings

Settings groups follow tasks rather than tracker modules.

- Personal: Account (profile, date of birth and sex, time zone, security), Appearance, Workspace devices.
- Configuration: Tracking preferences (nutrition, nutrient targets, bedtime and gym display), Places (zones and reconstruction), Activity rules (Places sport suggestions and digital categories), Journal (metrics, defaults and reminders).
- System: Integrations (provider connections, device pairing and AI access), Data & privacy (retention, exports and deletion).

Places device, preference and privacy views and Digital Activity device, category and privacy views reuse the same scoped editors as their contextual views. The legacy module settings views remain compatible with existing device pairing and diagnostics links. Journal configuration uses the shared metric and reminder editor. Upload settings no longer repeat the AI assistant panel. Existing settings URLs for nutrition and activity resolve to Tracking preferences, and the old body settings link resolves to Goals.

## Workspace devices

Home dashboards are stored by account and browser installation. Settings → Workspace devices lists and renames registered profiles. The first Home visit imports that installation's previous local layout. Mobile and desktop profiles are independent; resizing a window does not create another device. Layout writes require the exact revision and preserve other installations. Offline drafts remain local; conflicting server revisions require an explicit reload. Account data, calendar and tracker preferences remain shared. Appearance remains device-local. See [MCP configuration tools](mcp-connector.md#account-device-workspace-and-configuration-tools).

## Assistant guide

Settings → Integrations → Assistant guide holds one text per account for every connected assistant, with live values and a preview. See [Assistant guide](assistant-guide.md).

## Activity rules

Each place rule reads as one sentence, such as “At Gym, suggest climbing”, with its visit length. Edit, pause or remove a rule from its menu. App and website rules are grouped by category; renaming a category changes every rule in it. A rule for a more specific domain is checked before a rule for its parent domain.

## Weight goals

Body weight goals live exclusively in Goals. The active target and stable gain/loss/maintenance direction come from the selected goal and its stored baseline. A target range uses the nearest relevant edge. Accounts without a goal have no active weight target, including in Home and Body. Legacy stored weight target values remain untouched but are no longer active; the old write route rejects edits.
