# Notion projection retirement

**Status (2026-12-10):** Implemented on main; migration and remote cleanup not performed in production. [CI 48667420718](https://github.com/api0404/dacho-me/actions/runs/48667420718) on `cb5dc37`: production build, 59 backend unit tests, 36 PostgreSQL tests, 33 client model tests, Journal browser and Files/Notion settings smoke passed. Full release failed on navigation-smoke (Journal menu item absent from expected list) and goals-browser (missing fixture for GET /api/journal/prompts); deploy skipped.

The shared MCP Command Inbox replaces all synchronized tracker projections. There is no projection worker, provisioning endpoint, settings UI or per-record mapping in the active application. PostgreSQL remains canonical. Native MCP and inbox tool execution, existing command receipts, webhook routing and rate limits are unchanged.

Migration 0023 transfers only the old database/source identities into core.notion_retired_databases and drops core.notion_projections and core.notion_objects. This is additive migration history: older applied migrations are not edited. The manifest is not a synchronization system.

## One-time operator cleanup

After validating and backing up the database, deploy the migration and new code. Do not run an old application version against the new schema. Stop the app before applying the cleanup (avoid concurrent connection or Notion edits). Use the same DATABASE_URL and BETTER_AUTH_SECRET as the deployed app, with the matching compiled server.

From server/:
```sh
npm run cleanup:notion-projections -- --user ACCOUNT_ID
npm run cleanup:notion-projections -- --user ACCOUNT_ID --apply
```

The first invocation only inventories and validates; the second moves verified databases to Notion trash. It checks the stored parent, exact generated title and namespace, database/source identity, single source, managed schema and every active row's record key. It refuses to trash the inbox, unknown/moved databases, ambiguous provisioning and unrelated rows. Nothing is permanently deleted in Notion, and the script never deletes canonical records, credentials, command rows or receipts. After confirmed trash, the manifest entry is removed; reruns process remaining entries. A failed/uncertain result is retained for review. Avoid editing the retiring sources during the scan. Personal edits to managed rows are not distinguishable from original projections. Export any such edits before cleanup.

Previously disconnected connections, orphaned legacy tables and unresolved provisioning may require manual review in Notion. Do not disconnect the integration until cleanup is complete; disconnecting removes its manifest. The operator must explicitly refresh existing LLM Instructions/API Reference pages so they describe the command-only architecture; generated guides for new setups already do. Personal instructions are preserved.

The old read-projection architecture in migration history and historical benchmark documents is superseded. No projection credentials, timers or automatic recreation remain. Notion trash retention is governed by Notion. A later maintenance migration may drop the empty retirement manifest once every account has been reviewed.
