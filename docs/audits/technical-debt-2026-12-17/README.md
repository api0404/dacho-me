# Technical debt audit · 2026-12-17

**Audited source:** GitHub `main` at [`822120ddc169e0b625471576fad02d54af2ca1f7`](https://github.com/api0404/dacho-me/commit/822120ddc169e0b625471576fad02d54af2ca1f7), verified with GitHub and `git ls-remote`. The workspace was at `909deb8`. Source inspection and local checks used a separate checkout of the verified remote revision.

The highest priorities are dependency updates and a tested off-host recovery path. The most direct application fixes are aligning Widget authorization with account status and making Timeline reads bounded and diagnosable. The hosted release passed full validation and promotion for this commit. Production state, upstream provider accounts and physical devices were outside the verification environment. [Evidence and coverage](verification.md)

## Prioritized register

| Priority | Finding | Evidence at the audited revision | First deliverable |
| --- | --- | --- | --- |
| P0 | [A01 · Dependency advisories](findings.md#a01--dependency-advisories) | Registry audit and reviewed advisories | Compatible updates and a recurring release signal |
| P0 | [A02 · Off-host recovery](findings.md#a02--off-host-recovery) | Open operational gate and dated inventory | Retrieve and restore a current encrypted off-host copy |
| P1 | [A03 · Maintenance artifact retention](findings.md#a03--maintenance-artifact-retention) | Source and runbook | Reviewed checkpoint expiry and minimum free-space policy |
| P1 | [A04 · Promotion readiness](findings.md#a04--promotion-readiness) | Source and passing deploy job | Verify release identity, ledger and public/private routing after opening traffic |
| P1 | [A05 · Widget credential lifecycle](findings.md#a05--widget-credential-lifecycle) | Source mismatch | Shared account eligibility policy and lifecycle tests |
| P1 | [A06 · Widget Studio operations](findings.md#a06--widget-studio-operations) | Source and open device acceptance | Recovery and version lifecycle with real-device evidence |
| P1 | [A07 · Timeline read budget and failures](findings.md#a07--timeline-read-budget-and-failures) | Source, workload unmeasured | Separate summary/detail work and expose safe failure reasons |
| P1 | [A08 · Calendar semantics across domains](findings.md#a08--calendar-semantics-across-domains) | Source and migration | One cross-domain timezone-change fixture |
| P1 | [A09 · Browser history reads](findings.md#a09--browser-history-reads) | Unbounded default query paths | Bounded Training and Body overview contracts |
| P1 | [A10 · Places and Analytics recomputation](findings.md#a10--places-and-analytics-recomputation) | Bounded inputs, repeated work in source | Synthetic workloads and source-read budgets |
| P1 | [A11 · Provider execution and telemetry](findings.md#a11--provider-execution-and-telemetry) | Source and mocked lifecycle tests | Failure classes, last-success visibility and incremental RENPHO reads |
| P1 | [A12 · Export completeness and size](findings.md#a12--export-completeness-and-size) | Export projections and migration inventory | Versioned coverage manifest and bounded export |
| P2 | [A13 · Frontend ownership](findings.md#a13--frontend-ownership) | Size, change history and responsibilities | Extract one frequently changed workflow with existing browser coverage |
| P2 | [A14 · Shared contracts and rendering](findings.md#a14--shared-contracts-and-rendering) | Parallel schemas and render paths | Parity fixtures at the boundaries |
| P2 | [A15 · Reproducibility and acceptance evidence](findings.md#a15--reproducibility-and-acceptance-evidence) | Workflow, dependency inputs and open device/provider checks | Record Python inputs and close acceptance gaps |
| P2 | [A16 · Documentation drift](findings.md#a16--documentation-drift) | Current-state and roadmap sources | Refresh dated checkpoints against main and hosted evidence |
| P2 | [A17 · Narrow Goals card rendering](findings.md#a17--narrow-goals-card-rendering) | Locally observed in a passing Chromium fixture | Keep label and percentage units legible at 320px |

P0 calls for immediate triage or an operational decision. P1 covers material correctness, scale or recovery work. P2 covers maintenance improvements with narrower impact. Package advisory severity and audit priority are independent. Treat a source-confirmed control gap as implementation evidence and workload impact as a hypothesis until measured.

## Suggested delivery order

1. Run A01 and A02 in parallel. Validate dependency changes with the release suite. Use an isolated restore to establish recovery objectives.
2. Pair A03–A04 on migration-heavy release safety. In parallel, deliver A05 with existing Widget PostgreSQL coverage, then use A06 to close opt-in and device acceptance.
3. Establish A08 calendar fixtures before changing A07, A09 or A10, so optimized queries preserve date, precision and missingness contracts. Give provider work in A11 an explicit run budget.
4. Schedule A12 against the documented account-export contract. Apply A13–A15 and A17 in bounded slices where features already change. Keep A16 alongside these checkpoints.

[Implementation checkpoint](implementation.md) records work on A01, A03, A04 and A15.

[Historical backlog reconciliation](historical-backlog.md) maps all prior TD items to present evidence and follow-up. The [existing PostgreSQL regression audit](../../postgresql-regression-audit.md) retains the older regression contracts.
