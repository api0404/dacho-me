# 02A — Recurring encrypted off-host backups

**Status:** Server side live since 2026-12-26 ([setup](../../infra/backup/README.md)); gate stays open until a personal computer holds a copy  
**Priority:** P0  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** [01](01-postgres-regressions-core.md) and [02](02-postgres-regressions-recovery.md) regression verification; owner-approved destination, cost, recovery objectives and maintenance window.

## Objective

Protect irreplaceable personal history against VPS loss, storage failure, erroneous migrations or deletions and credential compromise. GitHub protects application source, not live PostgreSQL rows, private files or the secrets required to recover integrations. Historical Places visits, occupancy observations and predictions, nutrition history, goals, media and future digital activity and journal records must survive loss of the host.

Package 02 established synthetic restore mechanics and found no verified recurring off-host backup. The December 9 cutover archive is a point-in-time fallback, not an ongoing recovery policy. This package implements the missing operational protection. It is intentionally inserted before package 03 without renumbering existing packages.

## Required context

- [Repository guide](../../AGENTS.md)
- [Recovery runbook](../../infra/release/recovery.md)
- [TD-001](../technical-debt-backlog.md#td-001--backup-and-tested-recovery-of-persistent-data)
- [Package 02 evidence](02-postgres-regressions-recovery.md#checkpoint)
- [Cutover record](../migration/progress.md)

## Proposed initial policy

| Item | Proposed default |
| --- | --- |
| Frequency | Daily coordinated backup; automatic retry and freshness alerts |
| Storage | Encrypted Restic repository outside the production VPS and its failure domain |
| Retention | 14 daily and 8 weekly restore points |
| Recovery point objective (RPO) | At most 24 hours of data loss; verify actual backup age and adjust cadence if necessary |
| Recovery time objective (RTO) | Agree with owner after measuring a complete off-host restore |
| Restore rehearsal | Monthly and after significant storage/authentication changes |
| Scope | Authoritative PostgreSQL database, corresponding private files, recovery configuration and protected key material |

These are proposed defaults, not verified operational guarantees. A daily schedule alone does not ensure a 24-hour RPO if uploads are slow or fail. Select the destination and agree cost, recovery objectives and maintenance window before production setup.

## Work items

- [ ] Inspect existing VPS backup jobs, Restic version, available storage, PostgreSQL and file sizes and provider snapshot policy. Record evidence without reading or exposing production payloads unnecessarily.
- [ ] Obtain explicit approval of the off-host destination and cost. Prefer a separate failure domain and credentials; ensure compromise of the production host cannot silently remove every recovery point (append-only/immutable retention or independent protected copies where supported). Keep repository recovery keys and restore credentials separately accessible after total VPS loss.
- [ ] Implement a version-controlled, configurable backup script and systemd service/timer or equivalent scheduler. Keep secrets in restricted host configuration, not Git, CI output, command-line arguments or logs. Use restrictive permissions, single-run locking, bounded retries and safe cleanup; ensure services resume after failure.
- [ ] Capture a consistent database/file set following the runbook. Measure write quiescence and downtime, coordinate all writers, use a custom-format pg_dump and include uploads, pending uploads, avatars and referenced assets. Record release, schema/migration ledger, PostgreSQL version, roles/grants, file ownership and protected configuration/key recovery instructions. Avoid destructive operations on live data.
- [ ] Create a checksum manifest, validate the dump listing, publish an encrypted off-host snapshot, and verify retrieval. Prune only according to approved retention after a newer valid snapshot exists; separate backup and destructive maintenance permissions where feasible.
- [ ] Configure monitoring for failed/missed runs and stale off-host snapshots, integrity checks, duration, size and free space. Test notification delivery and retry behavior. Do not equate timer execution or a local archive with successful off-host protection.
- [ ] Perform a timed isolated restore from the actual off-host repository to a separate database/filesystem with external jobs paused. Verify checksums, migration ledger, sign-in, tenant isolation, representative tracking records, file bytes and integration-key recovery using safe checks. Do not expose restored production data to public endpoints or CI.
- [ ] Measure achieved recovery point and elapsed recovery time, document the agreed RPO/RTO, schedule monthly and post-change restore rehearsals, and close TD-001 only when the operational evidence supports it. If needed, assess more frequent backups or WAL archiving with coordinated file recovery.

## Acceptance criteria

- [ ] At least one real encrypted off-host snapshot is published and retrieved; a scheduled run succeeds without manual intervention. Its capture time and verified freshness meet the approved RPO.
- [ ] Backup failure, missed-run and stale-snapshot alerts are tested; interrupted backup cannot leave the app stopped or replace a valid backup with an incomplete one.
- [ ] Approved retention is configured and safe against accidental pruning; recovery keys and necessary configuration remain available independently of the VPS.
- [ ] A timed isolated restore from the remote snapshot verifies database, files, authentication and representative integrations within the agreed recovery objectives.
- [ ] Recovery runbook, operational evidence, TD-001 and roadmap checkpoints updated. Keep private operational identifiers and secrets in restricted records; record only safe evidence in public Git.
- [ ] Hosted regression CI passes and operational blockers are resolved before the next major production feature release.

## Out of scope

High-availability clustering, speculative enterprise disaster-recovery infrastructure, unconditional WAL archiving, unapproved paid subscriptions or production maintenance, and any actual production restore or destructive cleanup without separate authorization. A provider snapshot on its own does not substitute for the verified off-host recovery set.

## Verification and handoff

Test the script with synthetic data, failed capture/upload, concurrent invocation, retry and cleanup scenarios. Verify real scheduled backups and a remote restore only with approved access and destination. Record measured downtime, backup size, elapsed restore time, alert evidence and limitations. Use the existing release process for repository changes. The next package is [03 — Notion read-only MVP](03-notion-read-mvp.md); its disposable capability spike may proceed independently of this operational gate.

## Checkpoint

- Status: Planned — destination, cost, schedule and recovery objectives require approval.
- Implementation commit: —
- Scheduled backup evidence: —
- Off-host restore evidence: —
- RPO/RTO and remaining limitations: —
