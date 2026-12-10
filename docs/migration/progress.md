# PostgreSQL migration status

Production switched to PostgreSQL on December 9, 2026. The cutover release was `260032ba91efec8ea53a7a51ba71c8317e483b93`. [The release workflow](https://github.com/api0404/dacho-me/actions/runs/48392635610) completed successfully.

## Production

The web application, authorization and MCP routes, and background jobs use the dedicated socket-only PostgreSQL 16 cluster. Nginx serves the application normally. The service account can read and write application tables and has read-only access to the migration history. Schema changes run under a separate migration role. The release guard rejects deployment of a SQLite-era package after the PostgreSQL authority switch.

The final SQLite snapshot passed integrity and foreign-key checks. All 50 mapped tables were copied and the import replay passed. The protected Notion export captured all 11 owner sources and 8 additional sources. Eight unavailable legacy sources remain referenced in that backup. Historical occupancy model predictions were retained in the legacy backup. The PostgreSQL occupancy job records new ones. Launch used fresh browser sign-ins and preserved account IDs, password hashes, and API keys. The five Notion transforms completed without unresolved records. The protected file manifest verified 18 file and worker objects.

The final release passed type checking, production builds, the real PostgreSQL integration fixture, and the Chromium and WebKit release checks. Live checks verified sign-in with a temporary account, authenticated tracker routes, account export, file metadata, public pages, short links, and application health. The occupancy job wrote new PostgreSQL observations. The first Boostcamp run exposed 42 duplicate sets. The reconciliation used the protected cutover snapshot to remove those duplicates, retain all 347 original set IDs, and verify both linked recordings. After the fix, Boostcamp completed a fresh run with 203 unchanged sets, zero added or updated sets, and zero review items.

The legacy SQLite files, Notion exports, and legacy worker state are retained in a root-only VPS backup. The original cutover package contained no SQLite driver or Notion runtime adapter, and the migration staging schema was dropped. A custom PostgreSQL dump from the final import was restored successfully in an isolated database. Offline import tooling is kept under `server/scripts/` and stays outside the production package.

## Post-cutover checkpoint (2026-12-10)

The shared optional Notion MCP transport was deployed in `c41a029` ([deployment](https://github.com/api0404/dacho-me/actions/runs/48655243849)). Journal migration 0022 and projection retirement migration 0023 are in source only. [CI 48667420718](https://github.com/api0404/dacho-me/actions/runs/48667420718) on `cb5dc37`: production build, 59 backend unit tests, 36 PostgreSQL tests, 33 client model tests, Journal browser and Files/Notion settings smoke passed. Full release failed on navigation-smoke (Journal menu item absent from expected list) and goals-browser (missing fixture for GET /api/journal/prompts); deploy skipped. Off-host backup and production restore verification remain pending. See [current status](../current-status.md).
