# PostgreSQL backup and recovery

> Since 2026-12-26 the server makes nightly encrypted backups that personal computers fetch. See [dacho.me backups](../backup/README.md). The section below records the state before that.

## Verified on 2026-12-10

The production PostgreSQL 16 cluster listens on a local socket. WAL archiving is off and both archive destinations are unset. The VPS has a root-only December 9 cutover archive with PostgreSQL dumps and protected legacy migration inputs. The repository, systemd timer and service inventory, and readable root cron configuration did not show a recurring dacho.me backup. Restic is installed. No dacho.me repository, off-host retention, recent successful upload, or provider-level VPS snapshot policy was verified. The cutover archive covers its capture date.

Package 02 rehearsed recovery on disposable PostgreSQL 16.16. It dumped two synthetic accounts and representative records with `pg_dump`, archived the matching files, verified checksums, and restored into a separate database and file directory. A fresh process verified the packaged migration ledger, sign-in for both accounts, private file bytes and tenant denial, Weight and Places data, continued OwnTracks intake, OAuth tool access, upload API keys, and unsealing an integration credential with the restored key. No external provider was contacted. The host inspection read configuration metadata and archive metadata without opening the production backup payload.

## Recurring backup plan

Implementation is prioritized as [roadmap package 02A](../../docs/roadmap/02a-off-host-backups.md), the operational P0 gate before the next major feature release. The daily cadence, retention and recovery targets are proposed defaults until approved and tested.

1. **Approve the destination, schedule and owners.** Set up an encrypted, access-controlled off-host repository with a backup-only credential. Keep restore credentials and the repository recovery key in a separate restricted secret store. A daily coordinated dump with 14 daily and 8 weekly restore points is a proposal, subject to owner approval and measured capture time. RPO and RTO remain unset until the owner agrees to the maximum tolerable loss and downtime and a timed off-host restore supports them. If a daily dump cannot meet the approved RPO, evaluate PostgreSQL base backups and WAL archiving alongside file snapshot coordination.
2. **Capture a consistent set.** Stage in a root-only directory with `umask 077`. For the initial schedule, pre-copy large files if needed, then enter an approved maintenance window. Stop the application and its background jobs gracefully, wait for in-flight work to finish, and confirm any independent writers are paused. With writes quiesced, run `pg_dump --format=custom --no-owner --no-acl` against the authoritative database with the approved backup role. Capture the matching upload and pending upload directories, avatars and any still-referenced archived assets from the configured data directory. Resume service after capture and before off-host transfer. Database dumps taken online are transactionally consistent on their own. Files must come from the same write boundary.
3. **Record the configuration needed to boot.** Capture the application release identifier, PostgreSQL major version, migration ledger version, the runtime and migration role grants and bootstrap procedure, data directory layout and service configuration. Protect the original `BETTER_AUTH_SECRET` and any other required credentials separately or within the encrypted backup. The app uses that secret to unseal integration state. If `DACHO_CREDENTIAL_KEY` is set, protect it in the same way; see [Separate credential key](#separate-credential-key). Restoring to a different machine requires accessible runtime role credentials, mail and provider settings as applicable, and site configuration. Preserve permission and ownership information for filesystem restore.
4. **Publish and monitor.** Hash the dump and file archives and include their hashes, capture time, release identifier and file counts in the encrypted backup set. Verify `pg_restore --list` and the manifest before uploading. Publish the off-host snapshot ID only after success, alert the operator on failure or missed freshness, and regularly check repository integrity and sample downloaded artifacts. Monitor age of the last successful off-host copy, restore probe result, size and duration without logging records or secrets. Prune according to the agreed retention policy only after a newer backup has passed verification.
5. **Repeat isolated recovery.** Run the rehearsal after storage or authentication changes and schedule a timed off-host restore once the repository is active. The rehearsal should measure the time from retrieving a backup to restoring it and verifying sign-in, tenant isolation, reads and writes, files and integrations. Record the snapshot identifier and operational evidence only in the protected operations record.

## Restore procedure

1. Select the latest valid backup set, retrieve it to restricted staging, and verify its checksums and paired database/file timestamp. Prepare a separate PostgreSQL database and isolated filesystem on a compatible PostgreSQL major version. Keep restored routes private, set `DACHO_PAUSE_JOBS=true`, and block integration egress until approved. Keep the existing live database and data files available for rollback.
2. Recreate required PostgreSQL roles and grants, then run `pg_restore --exit-on-error --single-transaction --no-owner --no-acl --dbname=RESTORE_DATABASE app.dump` using the restore/migration role. Extract the matching file archive with appropriate ownership, and supply the original application secret from the protected store. Use the release from the snapshot or one that explicitly supports its schema.
3. Start the isolated app and verify its migration ledger, sign-in, authorization, files and byte ranges, tracker records, and safe integration tests. Compare counts and checksums from the manifest. For a production recovery, review accounts and credentials that may have been deleted, rotated, or revoked after the snapshot. Reconcile or invalidate them before routes and jobs are reopened so a restore cannot reintroduce revoked access.
4. Switch the application database connection and data paths together only after approval. Keep the previous database and files intact until verification succeeds. Release rollback normally switches application files and preserves PostgreSQL. The promoter refuses SQLite-era packages after the authority switch. Package 02 introduces no database schema change. Restoring an older snapshot discards later writes and requires its own approved recovery decision.

Local rehearsal command from the repo root after building the server and setting `DACHO_TEST_POSTGRES_URL` to an isolated cluster:

```bash
node --test server/test/postgres/restore.pg.test.mjs
```

[Recovery test](../../server/test/postgres/restore.pg.test.mjs) · [Release and rollback](README.md#release-and-recovery) · [Cutover record](../../docs/migration/progress.md)

## Separate credential key

By default the key for saved integration credentials is derived from `BETTER_AUTH_SECRET`, so changing that secret disconnects every integration. An optional `DACHO_CREDENTIAL_KEY` of at least 32 characters separates the two. It is not required and is not set by a release.

1. Add the key to the application environment and to the protected backup of that environment. Without it, credentials saved afterwards cannot be read.
2. Restart the app. It reads older values and saves new ones with the new key.
3. Run `node dist/scripts/reseal-credentials.mjs` from the release's server directory with the application's environment. It converts all older values in one transaction and reports values that it cannot read.
4. Only then can `BETTER_AUTH_SECRET` change without losing connections. Changing it still signs everyone out.

Releases from before this option cannot read converted values. Do not roll back past it without restoring the database.
