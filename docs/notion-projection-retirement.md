# Notion projection retirement

**Status (2026-12-14):** Projection runtime retired in the released baseline. Full validation and deploy job succeeded for `185ab98`; see [current status](current-status.md). Account-specific remote cleanup and direct production migration-ledger verification were not performed by this documentation review. The previous projection tables remain for rollback according to migration 0023.

The shared MCP Command Inbox replaces all synchronized tracker projections. There is no projection worker, provisioning endpoint, settings UI or per-record mapping in the active application. PostgreSQL remains canonical. Native MCP and inbox tool execution, existing command receipts, webhook routing and rate limits are unchanged.

Migration 0023 copies the old database and source identities into `core.notion_retired_databases`. The two projection tables stay in PostgreSQL for application rollback. Drop them in a follow-up migration once the previous release has been retired as a rollback target.

## One-time operator cleanup

After validating and backing up the database, deploy the migration and new code. Run remote cleanup after the rollback window has closed. Stop the app before applying the cleanup to avoid concurrent connection or Notion edits. Use the same DATABASE_URL and BETTER_AUTH_SECRET as the deployed app, with the matching compiled server.

From server/:
```sh
npm run cleanup:notion-projections -- --user ACCOUNT_ID
npm run cleanup:notion-projections -- --user ACCOUNT_ID --apply
```

The first invocation only inventories and validates; the second moves verified databases to Notion trash. It checks the stored parent, exact generated title and namespace, database/source identity, single source, managed schema and every active row's record key. It refuses to trash the inbox, unknown/moved databases, ambiguous provisioning and unrelated rows. Nothing is permanently deleted in Notion, and the script never deletes canonical records, credentials, command rows or receipts. After confirmed trash, the manifest entry is removed; reruns process remaining entries. A failed/uncertain result is retained for review. Avoid editing the retiring sources during the scan. Personal edits to managed rows are not distinguishable from original projections. Export any such edits before cleanup.

Previously disconnected connections, orphaned legacy tables and unresolved provisioning may require manual review in Notion. Do not disconnect the integration until cleanup is complete; disconnecting removes its manifest. The operator must explicitly refresh existing LLM Instructions/API Reference pages so they describe the command-only architecture; generated guides for new setups already do. Personal instructions are preserved.

The old read-projection architecture in migration history and historical benchmark documents is superseded. No projection credentials, timers or automatic recreation remain. Notion trash retention is governed by Notion. A later maintenance migration may drop the empty retirement manifest once every account has been reviewed.
