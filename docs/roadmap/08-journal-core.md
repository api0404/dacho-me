# 08 — Journal: core entries and reusable metrics

**Status:** Implemented in released baseline; live and device acceptance remain separate  
**Priority:** P1  
**Roadmap:** [Post-cutover roadmap](README.md)  
**Prerequisites:** 02. Digital Activity is a recommended sequence, not a hard dependency.

## Objective

Begin collecting qualitative and subjective numeric observations without a heavy journaling workflow.

## Required context

- [Repository guide](../../AGENTS.md)
- [journal-design.md](../journal-design.md)
- [postgresql-migration.md](../postgresql-migration.md)

Verify the current source and tests before implementation; earlier docs may describe legacy storage or proposed contracts.

## Work items

- [ ] Resolve initial reference types (workout, week, nutrition day, calendar day), access model and stable IDs. Avoid unstable reconstructed visit references until identity policy is defined.
- [ ] Implement PG schema and private entry CRUD, multiple optional references, reusable metric definitions and optional values; preserve metric scale/unit/version and effective vs creation time.
- [ ] Use consistent validation, permissions, revision/deletion/export semantics. Missing rating is not zero; allow notes-only, metrics-only and standalone entries.
- [ ] Build chronological list, responsive editor, reference selection and reusable metric selection/creation in existing UI patterns.
- [ ] Test multi-reference entries, numeric ranges and historical definition changes, tenant denial, concurrency and domain deletion. Record decisions for later context and analytics.

## Acceptance criteria

- [ ] User can create/edit/read/delete private entries without reminders, required ratings or separate domain-specific journal tables.
- [ ] References and numeric definition semantics survive edits; no cross-tenant access or fabricated values.
- [ ] Named tests and responsive UI checks pass; document initial scope and deferred decisions.

## Out of scope

Reminder engine, mandatory journaling, full-text/semantic retrieval and generic analytics.

## Verification and handoff

Follow the repository test and release guide. Record exact test commands, paths and results, CI evidence, changed contracts and unresolved blockers. Do not mark complete based on a proposed design or mocked UI alone. Keep production credentials and private records out of Git. Recommended next package: [09-journal-context-reminders-mcp](09-journal-context-reminders-mcp.md).

## Checkpoint

> Historical implementation evidence from 2026-12-10; see the release checkpoint below.

- Status: Implemented on main; no production activation
- Implementation commit: `8ee7497`, `436a670`, `3a47e6c`, `cb5dc37` (migration 0022)
- Verification evidence: [CI 48667420718](https://github.com/api0404/dacho-me/actions/runs/48667420718) on `cb5dc37`: production build, 59 backend unit tests, 36 PostgreSQL tests, 33 client model tests, Journal browser and Files/Notion settings smoke passed. Full release failed on navigation-smoke (Journal menu item absent from expected list) and goals-browser (missing fixture for GET /api/journal/prompts); deploy skipped.
- Decisions / remaining work: Independent opt-in module; immutable semantic versions with cosmetic rename/archive; initial workout, nutrition day, calendar day and ISO week references. Place visits, goals and milestones deferred. Unresolved references retain text and observations. Backup release gate remains open.

## Current acceptance checkpoint (2026-12-10)

> Historical heading retained for stable links. This is the 2026-12-10 acceptance record, not today's release status.

All three Journal PostgreSQL regression cases and the responsive Journal browser test passed. Native/Notion live tool acceptance, physical device checks, exhaustive recurrence/DST/restart coverage and full production acceptance remain open. The two failing existing browser fixtures need updates, not a bypass of CI. The off-host backup gate remains open.


## Release checkpoint (2026-12-14)

Full validation [49280737930](https://github.com/api0404/dacho-me/actions/runs/49280737930) and deployment [49281878781](https://github.com/api0404/dacho-me/actions/runs/49281878781) passed for `185ab98`. This supersedes earlier release-blocked status for the overall release, not individual unverified acceptance items. See [current status](../current-status.md). No independent live account/device checks were performed in this documentation review.
