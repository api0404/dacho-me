# 08 — Journal: core entries and reusable metrics

**Status:** Implemented candidate; validation and release gate pending  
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

- Status: Implemented candidate; no production activation
- Implementation commit: Journal implementation commit containing this checkpoint
- Verification evidence: Added named PostgreSQL and browser tests; see hosted CI for execution results.
- Decisions / remaining work: Independent opt-in module; immutable semantic versions with cosmetic rename/archive; initial workout, nutrition day, calendar day and ISO week references. Place visits, goals and milestones deferred. Unresolved references retain text and observations. Backup release gate remains open.
