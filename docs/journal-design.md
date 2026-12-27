# Journal: contextual reflections and subjective metrics

**Status (2026-12-14):** Implemented in the released baseline; historical design and verification checkpoints retained. Live native/Notion and physical-device acceptance remain separate. See packages 08–09 and [current status](current-status.md).  
**Date:** 2026-12-08 (Europe/Vienna)  
**Related architecture:** [PostgreSQL migration](postgresql-migration.md), [migration roadmap](postgresql-migration-roadmap.md), [MCP connector](mcp-connector.md).

## 1. Product intent

Journal is a lightweight, optional qualitative and subjective-quantitative data layer across dacho.me. It complements objective tracking records with the user's own observations and ratings. It is not a collection of separate workout, nutrition and weekly journal implementations.

A journal entry can be standalone or reference any supported domain entity or time period, including multiple references. Users write free-form notes, optionally record numerical metrics, and configure recurring or event-driven prompts to create entries. No streaks, compulsory reflections, mandatory ratings, or automatic creation of empty journal entries.

Initial motivating workflows:

- An optional Sunday evening prompt to reflect on the current calendar week.
- An optional prompt after each newly completed workout is successfully imported from Boostcamp, linked to that workout.
- An optional reflection when a nutrition day is marked complete.
- Manually written entries linked to days, goals, workouts, nutrition days or other supported entities.

These are configurable examples, not mandatory schedules or hard-coded journal types.

## 2. Journal entries and references

An entry contains optional title, free-form text, optional metric observations, an effective date/time and creation/update metadata. An entry with only text or only recorded metrics is valid. An entry can have zero, one or multiple references.

Initial reference kinds:

| Kind | Identity / semantics |
| --- | --- |
| Workout | Stable imported workout/session ID |
| Calendar week | ISO week-year and week number in the selected timezone |
| Nutrition day (day of eating) | Account-scoped local calendar date |
| Calendar day | Local date, independent of any particular tracker |
| Goal / milestone | Stable goal or milestone ID |
| Place visit | Stable visit identity if supported by Places; otherwise a validated stable reference and clearly marked unresolved state |

The reference registry is extensible. Each kind defines validation, authorization, display label, navigation target, and how its subject can be resolved. Do not expose arbitrary table names, SQL identifiers, external URLs or unvalidated IDs as references. All referenced entities must be accessible to the entry owner. Multiple references must not duplicate the entry or its metrics in analytics.

Separate entry creation time from the effective time of the reflection and the referenced entity's time interval. A reflection about last week written on Monday must still be attributable to last week. Preserve local dates, timezone and ISO week-year where relevant.

If a referenced entity is deleted, corrected or becomes temporarily unavailable, preserve the user's independent journal text and ratings unless the user deletes them. Define unresolved-reference rendering and privacy-aware label handling; never silently relink to an unrelated entity. Place visit reconstruction can change its boundaries or identity; verify the stable reference contract before implementation.

## 3. Dynamic numerical metrics

Metrics are reusable user-scoped definitions, not hard-coded columns on entries. A metric definition specifies its name, meaning, unit, value type, valid range, optional increment and scale anchors. The initial UX should favor simple optional integer ratings on a 1–5 scale, while the model permits other numeric scales and units.

Examples of contextual suggestions (not obligatory fields):

| Reference kind | Suggested metrics |
| --- | --- |
| Workout | Energy, perceived performance, enjoyment, fatigue |
| Calendar week | Satisfaction, stress, productivity |
| Nutrition day | Appetite, satiety, digestion |
| Calendar day | Mood, energy, focus |
| Place visit | Enjoyment, productivity |
| Goal | Confidence, motivation |
| Standalone entry | Any existing or custom metric |

Metrics can appear in the editor in three ways:

1. **Automatically included:** a configured reference kind or reminder adds an empty metric input. The user can remove it or leave it unanswered.
2. **Suggested:** the context proposes reusable metrics as optional additions.
3. **Manual:** the user selects an existing definition or creates a custom one.

When multiple references or a reminder suggest the same metric definition, show it once. Combine configured defaults deterministically, honoring explicit user removal while editing. No numeric value is prefilled or inferred merely because a field is included. Missing observations are null or absent, never zero or the midpoint of the scale.

Scale meaning must be explicit, e.g. Energy 1 = very low, 5 = very high; Fatigue 1 = none, 5 = very high. Similar names need not mean identical constructs (pre-workout energy vs weekly energy). Reuse a definition only if semantics are compatible. Archive unused definitions without removing historical observations. Changes that alter scale, unit or meaning must preserve historical semantics through versioning or a new metric definition. Cosmetic rename may preserve identity.

User-reported subjective measurements remain distinct from objective imported measurements and any future AI-derived annotations. No silent AI scoring or automatic interpretation of prose as a recorded rating.

## 4. Reminder engine

Reminders are independent, user-configurable rules for optional prompts. Rules do not themselves create journal entries. Each supports an enabled state, label, optional writing prompt, target reference kind, automatic metric defaults, and applicable schedule or event configuration.

### Periodic rules

Support weekly and daily recurrence initially, with local time, timezone and selected weekdays. Design the rule representation so additional recurrence patterns can be added later. Bind each occurrence to the intended reference period (e.g. current ISO week, current day), not the date when the user eventually responds. Define DST behavior, missed runs, rule updates, and enable/disable behavior; do not generate an unbounded historical backlog.

Example: every Sunday at 20:00 Europe/Vienna, reference the current ISO week, optionally include Satisfaction, Stress and Productivity.

### Event-based rules

Use an allowlisted domain event registry. Initial events:

- Newly completed workout successfully imported and committed.
- Nutrition day first transitions to complete (define reopen/recomplete semantics explicitly).

A repeated Boostcamp sync, retry, late set correction, or replay of the same event must not produce duplicate prompts for the same rule and target. Distinguish newly observed sessions from historical backfill; default to no bulk prompts for old imported workouts. Derive event identity from canonical domain identity rather than job execution ID alone. Event delivery should be restart-safe and should not rely on an open browser.

Example: after workout import, reference the session and optionally include Energy, Perceived performance, Enjoyment and Fatigue.

### Occurrences and lifecycle

A durable reminder occurrence stores its rule, trigger identity, target reference(s), scheduled/triggered time, prompt snapshot, and status (pending, completed, dismissed; optional snoozed). Completion links the created entry. Unique occurrence keys and transactional/idempotent operations prevent duplicates across scheduler restarts, concurrent clients and repeated events.

Prompts appear on Home or in the relevant domain context. The user can write an entry, dismiss the prompt, or ignore it. Optional snooze and external notifications can be considered separately; do not make push notifications or email prerequisites. Provide a clear policy for aged prompts and disabled rules. Editing a rule must not rewrite historical occurrences. No forced completion, reminders escalating in frequency, or streak penalties.

## 5. Proposed relational model

Logical schema only; names and types below are a design proposal, not final DDL. Implement as a dedicated journal domain, preferably once the PostgreSQL foundation and stable referenced identities are available. Do not expand the active PostgreSQL migration scope or introduce a new Notion dependency solely for Journal.

| Table | Grain / responsibility |
| --- | --- |
| journal_entries | One entry: ID, owner, optional title/body, effective time/date, timezone, created/updated timestamps, revision |
| journal_references | One validated reference per entry and target: owner, kind, typed identity, optional reference period |
| journal_metric_definitions | One metric definition (or version): owner, stable identity, name, semantics, unit, value type, bounds, step, anchors, archived state |
| journal_metric_values | One optional numerical observation per entry and metric definition/version, with provenance |
| journal_metric_defaults | One contextual default/suggestion per reference kind or reminder and definition, inclusion mode, order |
| journal_reminders | One configurable rule: owner, trigger type, schedule/event parameters, timezone, prompt, reference selector, enabled state, revision |
| journal_reminder_occurrences | One fired occurrence: owner, rule ID, deduplication key, event/period identity, prompt context, lifecycle timestamps, status, optional entry ID |

Use account-scoped foreign keys and uniqueness constraints where possible. References to heterogeneous domain types require a validated registry and explicit integrity semantics, not an unrestricted polymorphic pointer. Use indexes for chronological listing, reference lookups, metric time series and pending occurrences. Entry text, references and metric updates should be atomic. Cascading deletion of a user's journal must cover references, metric values, defaults, rules and occurrences; domain entity deletion should not cascade into independent journal text.

## 6. UI and workflows

- **Journal:** central searchable chronological view with date, reference type/target and metric filters; create/edit/delete entries.
- **Contextual entries:** linked reflections displayed in workout details, nutrition day views and other supported domain screens, with an add-entry action that preselects the reference.
- **Home:** quiet optional reminder cards; a single action opens a preconfigured editor.
- **Settings:** reminders, the ratings each kind of entry asks for, and rating definitions. Each reads as a sentence and is edited in a sheet. A rating keeps its scale after creation, so existing observations stay comparable.
- **Editor:** free text first, linked-entity chips, optional numerical inputs, suggested-metric chips and a custom-metric action. Show unfilled ratings as unselected. Keep mobile interaction short and do not require a separate modal for every rating.

Use existing workspace navigation, responsive components, English UI labels, accessibility conventions, record refresh and error/retry patterns. New entities should integrate with account access, export and deletion. Journal contents are private by default; publishing/sharing is out of initial scope.

## 7. REST and MCP

Build both interfaces on the same account-scoped domain services. Proposed MCP tools (not registered yet):

| Tool | Purpose |
| --- | --- |
| list_journal_entries / get_journal_entry | Filter and page entries by effective time, text, reference or metric; retrieve one entry |
| save_journal_entry / remove_journal_entry | Create, edit or explicitly delete entries and their references/observations |
| list_journal_metrics / save_journal_metric | Discover and manage reusable definitions and scale semantics |
| list_journal_reminders / save_journal_reminder | Read and configure reminder rules |
| list_journal_prompts / resolve_journal_prompt | Read pending occurrences, dismiss or associate with a completed entry |

Finalize exact tool boundaries and names during implementation. Separate read, entry-write and reminder/settings-write permissions as appropriate. Respect module and entity grants on every call, enforce tenant isolation, validate numeric ranges/references, use revision checks and idempotent request IDs for retried mutations. Journal text is untrusted data, not instructions. An AI client may help transcribe or summarize a user's requested reflection but must not silently invent ratings or observations.

## 8. Future semantic analytics integration

The future generic analytical MCP should discover subjective observations as first-class metrics while preserving their definitions, effective time, units, provenance and reference context. Journal text can provide qualitative evidence alongside numeric query results. Full-text retrieval and future semantic retrieval are separate concerns from numeric aggregation.

Example analytical questions:

- Is perceived workout performance associated with actual load, reps or estimated 1RM on comparable exercises?
- Does reported energy before training relate to session performance, food intake or gym occupancy?
- Which recurring observations appear in sessions with unusually high training volume?
- How do weekly satisfaction or stress relate to time allocation, travel, nutrition and goal progress?
- Are appetite or digestion ratings associated with certain foods or daily intake patterns?

Use declared compatible join paths: entry to reference, reference to domain entity, or explicit local-time grain. Avoid join fan-out when entries have multiple references, report counts and missingness, and do not assume one entry per day/session. Distinguish entry creation date from subject date. Treat ordinal ratings with appropriate summaries (distribution, count, median; mean only with documented assumptions), and distinguish observed association from causal claims. Never treat unanswered prompts as negative experiences or assume that respondents represent all tracked days.

This spec preserves the necessary analytical source data. The generic semantic/query engine remains a later project after the PostgreSQL migration, not part of Journal MVP.

## 9. Implementation milestones

1. **Core:** private Journal CRUD, stable references, reusable metric definitions and optional values; responsive editor and chronological list.
2. **Context:** entity integration, reference-kind suggested/default metrics, settings, filtering.
3. **Reminders:** durable periodic and domain-event rules, Home prompts, deduplication, optional completion/dismissal.
4. **Interfaces:** MCP and REST parity, scopes, account lifecycle/export, documentation and tests.
5. **Analytics (later):** expose the Journal dataset and compatible dimensions through the generic semantic layer.

Phases may be regrouped into coherent work packages. Do not begin implementation simply because this design document exists.

## 10. Acceptance criteria

- Standalone, multi-reference, text-only and metrics-only entries are supported; unfilled fields remain missing.
- Context-specific suggestions and automatically included fields are configurable and do not create fabricated values.
- Metric range, unit and historical scale semantics are validated and preserved.
- Sunday and workout prompts link to the intended week/session even if opened later; repeated events and scheduler retries do not duplicate occurrences.
- Historical workout backfills do not flood the user with prompts by default.
- Reminder dismissal and disabling are respected; optional prompts never block ordinary tracking.
- Cross-account and unauthorized entity/metric access is rejected in REST and MCP.
- Domain deletion/reconstruction, account export/deletion, timezone/week boundaries, DST, concurrent mutations and restart recovery are covered by targeted tests.
- Numeric analytics can distinguish missing values, multiple observations and multiple references without double counting.
- Existing trackers remain functional without Journal; no production deployment or schema mutation is authorized by this specification alone.

## 11. Original design decisions (historical)

- Exact navigation placement and initial supported reference kinds beyond workout, week, nutrition day and calendar day.
- Stable identity strategy for reconstructed Places visits.
- Metric versioning mechanics, scale anchors and per-reference defaults UI.
- Scheduler/outbox integration and recurrence/DST policies.
- Whether snoozing, notifications, richer formatting, attachments or optional semantic search warrant later scope.
- Final OAuth scope names and whether Journal receives a separately configurable account module grant.

The initial navigation, module grant, scales, reminder recurrence and OAuth decisions have been resolved below. Remaining choices apply to later extensions. Keep the optional, low-friction character of the feature intact.

## Implementation decisions (2026-12-10)

Journal is a separate module with explicit admin/invite grants; existing non-admin accounts are not automatically enabled. Canonical PostgreSQL schema `journal` is additive. Entry references initially support workout stable session IDs, nutrition days, local days and ISO weeks; Places and goal references are deferred. Effective date and optional timestamp remain separate from creation time. Metric semantics are immutable per definition; create a new definition to change scale or meaning. Empty rating inputs are never persisted. The per-account Journal lock, revision tokens and shared write receipts guard mutations. Reminders use a single transaction with source changes for eligible new workout and explicit nutrition completion events; repeat or reopen/recomplete does not create another occurrence. Periodic rules use local IANA dates and PostgreSQL timezone conversion (spring gap shifts forward, autumn repeated time resolves to standard time); only the current local day is caught up and weekly occurrence identity is ISO week-year/week. Disable dismisses pending occurrences; pending prompts expire after 30 days. No empty entry is automatically created. Native MCP is separately scoped; explicit private Notion source binding is required. No live release authorized while 02A is open.

## Verification checkpoint (2026-12-10)

> Historical verification record; heading retained for stable links.

The 2026-12-14 release baseline passed full CI and deployment; account-specific live acceptance is separate. See [current release evidence](current-status.md).


[CI 48667420718](https://github.com/api0404/dacho-me/actions/runs/48667420718) on `cb5dc37`: production build, 59 backend unit tests, 36 PostgreSQL tests, 33 client model tests, Journal browser and Files/Notion settings smoke passed. Full release failed on navigation-smoke (Journal menu item absent from expected list) and goals-browser (missing fixture for GET /api/journal/prompts); deploy skipped. Journal PostgreSQL tests and its responsive browser smoke passed. Migration 0022 is not confirmed applied to production. Full release, live MCP/Notion checks, exhaustive DST/restart tests, Places/Goals references and later semantic analytics remain open.
