# Technical debt audit · 2026-12-17

**Current reviewed source:** GitHub `main` at [`f5f37ef`](https://github.com/api0404/dacho-me/commit/f5f37eff3a33cfe0b9dad7b98868dc580958d9e7). **Original baseline:** [`822120d`](https://github.com/api0404/dacho-me/commit/822120ddc169e0b625471576fad02d54af2ca1f7). The [original findings](findings.md), [baseline verification](verification.md) and [historical backlog reconciliation](historical-backlog.md) retain their original scope.

**Release evidence:** Full validation and dependency review passed for `f5f37ef`. The promotion log records protocol 4, migration `0042-widget-gateway.sql` and the candidate SHA as the live release. Physical device behavior, live provider synchronization, timer monitoring and off-host recovery remain separate checks. [Full validation](https://github.com/api0404/dacho-me/actions/runs/50080417141) · [Dependency review](https://github.com/api0404/dacho-me/actions/runs/50080417265) · [Promotion job](https://github.com/api0404/dacho-me/actions/runs/50080454536/job/154403027407)

The remaining P0 is a verified off-host restore. The next correctness work is the account calendar and the Widget Gateway upgrade/rollback contract. Timeline and large history reads remain the main performance follow-ups.

## Prioritized register

| Priority | Finding | Status on reviewed main | Remaining work |
| --- | --- | --- | --- |
| P0 | [A01 · Dependency advisories](findings.md#a01--dependency-advisories) | Implemented and verified. npm and Windows PyPI checks passed | Continue scheduled review |
| P0 | [A02 · Off-host recovery](findings.md#a02--off-host-recovery) | Open | Retrieve and restore a current encrypted off-host copy |
| P1 | [A03 · Maintenance artifact retention](findings.md#a03--maintenance-artifact-retention) | Implemented. Capacity preflight exercised by promotion | Verify installed timer alerts, inventory and sustained disk headroom |
| P1 | [A04 · Promotion readiness](findings.md#a04--promotion-readiness) | Implemented. Protocol-4 promotion and post-opening checks passed | Retain equivalent evidence on subsequent schema releases |
| P1 | [A05 · Widget credential lifecycle](findings.md#a05--widget-credential-lifecycle) | Implemented and regression-covered in the gateway | Verify revoke and binding renewal on a physical device |
| P1 | [A06 · Widget Studio operations](findings.md#a06--widget-studio-operations) | Partial. Older referenced versions stay visible and deletion revokes device credentials | Define version storage retention and verify publication/recovery on device |
| P1 | [A07 · Timeline read budget and failures](findings.md#a07--timeline-read-budget-and-failures) | Open | Separate summary/detail work and expose safe failure reasons |
| P1 | [A08 · Calendar semantics across domains](findings.md#a08--calendar-semantics-across-domains) | Open. Baseline reproduced an Intl/PostgreSQL alias mismatch locally | Add cross-domain timezone-change and cross-tzdata fixtures |
| P1 | [A09 · Browser history reads](findings.md#a09--browser-history-reads) | Open | Bound Training and Body overview contracts |
| P1 | [A10 · Places and Analytics recomputation](findings.md#a10--places-and-analytics-recomputation) | Open | Establish synthetic workload and source-read budgets |
| P1 | [A11 · Provider execution and telemetry](findings.md#a11--provider-execution-and-telemetry) | Partial. Native Node adapters supersede the subprocess findings | Measure complete-run cost, pursue incremental RENPHO reads and confirm live provider parity |
| P1 | [A12 · Export completeness and size](findings.md#a12--export-completeness-and-size) | Open. Gateway adds owned Widget stylesheet and binding state to inventory | Version a redacted coverage manifest and bound large exports |
| P2 | [A13 · Frontend ownership](findings.md#a13--frontend-ownership) | Open | Extract a frequently changed workflow with existing browser coverage |
| P2 | [A14 · Shared contracts and rendering](findings.md#a14--shared-contracts-and-rendering) | Partial. Home registry/server parity now has an automated contract check | Exercise Public Pages parity across server HTML, hydration and preview |
| P2 | [A15 · Reproducibility and acceptance evidence](findings.md#a15--reproducibility-and-acceptance-evidence) | Build work implemented. Windows build published and Python provider dependencies removed | Complete physical Windows/iPhone and authorized provider pilots |
| P2 | [A16 · Documentation drift](findings.md#a16--documentation-drift) | Current source and release checkpoints refreshed | Continue dating source, hosted validation, promotion and device evidence separately |
| P2 | [A17 · Narrow Goals card rendering](findings.md#a17--narrow-goals-card-rendering) | Fixed in source and covered by the browser suite | Retain 320px and desktop coverage |
| P1 | [A18 · Widget Gateway cutover compatibility](hardening-progress.md#a18--widget-gateway-cutover-compatibility) | New finding. Migration changes the database contract and the device URL | Rehearse forward recovery on schema 0042 and confirm device upgrades |

P0 calls for immediate triage or an operational decision. P1 covers material correctness, scale or recovery work. P2 covers maintenance improvements with narrower impact.

## Remaining delivery order

1. Close the off-host recovery evidence in A02. Verify the protocol-4 timer and capacity reporting on the host as part of A03.
2. Exercise the Widget Gateway upgrade path and a forward recovery package against migrated data. Use the same physical pilot to close the lifecycle and publication checks in A05, A06 and A15.
3. Establish A08 calendar fixtures before optimizing Timeline, history and aggregation in A07, A09 and A10. Measure A11's new transport and importer against representative workloads.
4. Schedule A12 against the account export contract. Include new Widget state and explicitly document exclusions. Improve frontend ownership and Public Pages parity as those areas change.

[Implementation checkpoint](implementation.md) records A01, A03, A04 and A15. [Post-audit review](hardening-progress.md) records the current delta, including A18 and hosted evidence.
