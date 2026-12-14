# Optional Notion adapter — command-only transport

**Status (2026-12-14):** The unified typed Command Inbox and projection retirement are in the released baseline. Account-specific remote cleanup and live acceptance remain separate. See [current status](current-status.md) and [retirement runbook](notion-projection-retirement.md).

## Purpose and boundaries

PostgreSQL is the sole authority. Native [MCP](mcp-connector.md) is preferred when the client supports it. The optional Notion adapter lets an assistant using the official Notion connector invoke the same typed tracker tools without a direct custom MCP connection. Notion is a transport, not a tracker database or a second source of truth. No domain calculation, startup, tracker read/write or storage depends on Notion.

```mermaid
flowchart LR
  A[Native MCP client] <--> B[Shared tracker tool registry]
  C[Notion connector] <--> D[Private Command Inbox]
  D <--> E[Inbox worker]
  E <--> B
  B <--> F[Canonical domain services / PostgreSQL]
```

The previous synchronized projection system is superseded. It is not a fallback or a second read path in the current source. Historical implementation and benchmarking remain in [packages 03](roadmap/03-notion-read-mvp.md) and [04](roadmap/04-notion-expansion-commands.md) and Git history.

## Configuration and authorization

[Notion OAuth onboarding](notion-oauth.md) is available when the server's OAuth client is configured. New users can duplicate a private copy of the public blank template; existing users can authorize the same private parent without replacing their inbox. The internal-token flow remains available. OAuth uses a separate shared webhook subscription.

Connect a private, explicitly selected Notion parent using Settings → Notion. Integration credentials are encrypted and retained locally in `core.notion_connections`. Server activation requires DACHO_NOTION_ADAPTER_ENABLED=true; inbox processing additionally requires DACHO_NOTION_COMMANDS_ENABLED=true and explicit account consent. The settings page supports connection, guide provisioning, inbox enable/disable, repair of uncertain inbox provisioning, credential rotation and disconnect. The generated guide does not overwrite existing personal instructions.

Anyone with edit permission on the private inbox can submit allowed commands for the connected account. Do not share that access casually. Account and module permissions are checked before execution and replay. Native MCP uses OAuth scopes; the Notion transport uses the same scope names with account-managed grants bound to the provisioned inbox. Places, Digital Activity, Journal and Public Pages are separate opt-ins. Existing environment-bound grants are a legacy compatibility path until the owner saves settings. Do not assume a scope is enabled merely because its tool exists in source.

## Protocol and tool coverage

Use the single envelope {action,requestId,input}. `describe_tools` discovers authorized tool names and the exact JSON schemas derived from native registrations. The inbox invokes the same domain handlers as native MCP. No flat command compatibility dispatcher or generic SQL is supported.

Read/write outcomes use structured JSON receipts. An outer success can include failed batch items. Store and replay the response for an identical request ID/intent; conflicting intent is rejected. Fresh reads use a new request ID. Use current revisions and explicit confirmation where the tool requires them. See the [command reference](notion-command-reference.md) and [LLM guide](notion-llm-guide.md).

Nutrition, body, training, Boostcamp, goals, movement, tracker summaries, time series/comparisons, Places, occupancy and digital activity have registered tool families. Journal adds eleven scoped tools in the candidate. Library/files/fitness media tools are not automatically exposed through the tracker inbox. All previous projection kinds have corresponding tool families, but detailed parity is still an acceptance task. No raw database credentials, arbitrary SQL or automatic propagation of page edits are allowed.

## Delivery, failure and privacy

Signed page webhooks accelerate direct command fetches; persisted wake-up state and fallback polling recover missed events. The scheduler checks every 20 seconds; normal fallback is one minute, or ten minutes for the bound webhook source. Bounded polling, request budgets, persisted Retry-After, account locks and canonical receipts remain. See [webhook protocol and measured latency](notion-webhooks.md). The measured median of 4.16 s and maximum of 7.05 s refer to the prior production transport, not a new post-retirement benchmark.

Acknowledge only after the canonical operation/receipt is committed. A failed Notion acknowledgement must not cause another mutation. Never interpret a pending page as success. Avoid SQL connector queries: create and fetch the exact command page. Sensitive outputs and request payloads may persist in Notion and receipts; automatic receipt retention has not been implemented. Disconnect removes local connection metadata, not remote pages.

## Projection retirement and acceptance

Migration 0023 replaces the historical mapping tables with a minimal retirement manifest. The offline cleanup command is separate from application startup and scheduling. It defaults to read-only inventory; only explicitly applied, verified old databases are moved to Notion trash. See the [operator runbook](notion-projection-retirement.md). Old copies are not automatically removed or refreshed.

[CI 48667420718](https://github.com/api0404/dacho-me/actions/runs/48667420718) on `cb5dc37`: production build, 59 backend unit tests, 36 PostgreSQL tests, 33 client model tests, Journal browser and Files/Notion settings smoke passed. Full release failed on navigation-smoke (Journal menu item absent from expected list) and goals-browser (missing fixture for GET /api/journal/prompts); deploy skipped.

Full release, backup gate, tool-level field/filter parity, post-release live discovery/read/write tests, guide updates in the actual Notion workspace and explicit cleanup remain open.

Public Pages are also registered in the shared toolset. Read, draft-write and publication rights are selected independently in Settings → Notion adapter → Tool permissions and bound to the provisioned inbox. All supported tracker scopes use the same policy. Legacy environment grants apply only until an existing owner saves their first policy. See the command reference for the draft, revision and explicit confirmation protocol. No migration or projection is required.
