# Hardening follow-up — 2026-12-17

The original findings and evidence refer to audited 822120d. This follow-up records candidate changes separately.

| Finding | Source work | Remaining evidence |
| --- | --- | --- |
| A05 | Generic Gateway [#40](https://github.com/api0404/dacho-me/pull/40) merged with full PR checks; [#41](https://github.com/api0404/dacho-me/pull/41) adds serialized active-token quota, active-account creation/approval checks and regression cases | Follow-up CI, device acceptance |
| A06 | #41 preserves older current drafts and publications in recent history; no automatic deletion | Deliberate retention policy, publication and physical device acceptance |
| A11 | Redacted worker failure classes and synthetic subprocess regression tests | CI, incremental RENPHO pulls, representative budgets and live acceptance |
| A14 | Actual client Home registry is compared against the shared server/MCP schema, including repeatable and stable IDs | CI, Public Pages rendering parity and end-to-end additions |
| A16 | Current-status, documentation index and provider/timeline checkpoints distinguish the audited release and merged Gateway | Keep later release and device evidence current |
| A17 | #41 targets narrow Goals title and percentage wrapping with browser assertions | Browser CI, physical layout acceptance |

No findings are marked closed on implementation alone. The audit's other findings and operational gates remain unchanged.
