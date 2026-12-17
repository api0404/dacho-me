# Implementation checkpoint

[Audit index](README.md) · [Original findings](findings.md) · [Release runbook](../../../infra/release/README.md)

| Finding | Implemented | Operational evidence or follow-up |
| --- | --- | --- |
| A01 | Updated Better Auth/API Key, MCP SDK, Zod, Vite and affected transitive dependencies. The MCP input element budget is enabled alongside its existing HTTP body limit. Archiver uses its version 8 ZIP API, preserving streaming and ZIP64. Release validation checks npm advisories, and a scheduled workflow reviews npm and PyPI dependencies. | Both npm audits and the local pinned PyPI scans report zero known advisories. The reviewed current release no longer packages the earlier Boostcamp Git dependency. |
| A03 | Added a pre-maintenance capacity check, daily systemd headroom check, checkpoint report and explicit per-ID cleanup under the release lock. The 30-day policy keeps the newest two complete successful sets and checks journal and database identity before any deletion. | The protocol-4 promotion exercised the headroom preflight. Confirm the VPS timer and its monitoring independently. Off-host backup remains tracked in [package 02A](../../roadmap/02a-off-host-backups.md). |
| A04 | Added exact candidate ledger verification and backend/web release identity, bounded PostgreSQL probes, and checks of public HTML and the private API's signed-out response after traffic opens. After the maintenance commit point a probe failure preserves the database. | Protocol 4 applied 0042 and reopened traffic successfully in the hosted promotion. Authenticated synthetic smoke is part of full validation. |
| A15 | Pinned Python 3.12 dependencies in the implementation commit and added a Windows build dependency inventory. The later native provider merge removed the Python provider runtime. The Windows build and publication passed. | Physical iPhone/Scriptable and Windows setup, resume, revoke and version upgrade, plus authorized provider pilot checks, still need corresponding devices/accounts. Hosted packaging is separate evidence. |

The original report and its tested revision remain historical evidence. This change contains application and release-helper updates for the four selected findings. Production promotion and live device acceptance are recorded separately.

Local checks passed for TypeScript, both production builds, the server and client model suites, PostgreSQL auth/migration smoke, five targeted Chromium jobs, the pinned Python worker environment and the Python release suite including a real checkpoint and rollback. The broader local PostgreSQL run repeats the timezone-alias failure already recorded under A08.

The [post-audit review](hardening-progress.md) records deployment evidence and the native provider transition at the newer reviewed revision.
