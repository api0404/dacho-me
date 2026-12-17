# Historical backlog reconciliation

[Audit index](README.md) · [Findings](findings.md) · [Original technical debt backlog](../../technical-debt-backlog.md) · [Original rework record](../../technical-debt-rework.md)

This table re-triages the earlier TD IDs against the audited `main`. Release and device evidence are recorded in [verification.md](verification.md).

| Earlier ID | Disposition at `822120d` |
| --- | --- |
| TD-001 | Open for off-host loss. Promotion now takes a retained local PostgreSQL checkpoint. [A02](findings.md#a02--off-host-recovery) · [A03](findings.md#a03--maintenance-artifact-retention) |
| TD-002 | Leaflet map components are in use. Retain the proxy/grid fallback and physical interaction acceptance. [Places reference](../../places.md) |
| TD-003 | Durable street-map default and preserved historical choices are implemented. Keep migration and opt-out coverage. [Places reference](../../places.md) |
| TD-004 | Source clears the selected address on coordinate edits. Keep the edit regression. [Zone editor](https://github.com/api0404/dacho-me/blob/822120ddc169e0b625471576fad02d54af2ca1f7/client/src/features/places/PlacesZones.vue) |
| TD-005 | npm/APT/browser/pip caching and overlapping build/preparation exist. A cold/warm timing baseline remains open. [A15](findings.md#a15--reproducibility-and-acceptance-evidence) |
| TD-006 | Bounded parallel scheduling exists. Hosted full validation ran 25 jobs with three workers. [Verification](verification.md) |
| TD-007 | Notion is no longer the hot read path. Personal nutrition catalog fullness and shared reference search costs remain. [A09](findings.md#a09--browser-history-reads) · [A10](findings.md#a10--places-and-analytics-recomputation) |
| TD-008 | Visible-card dependency selection exists. Timeline's summary reader and other broad dependencies need budget checks. [A07](findings.md#a07--timeline-read-budget-and-failures) |
| TD-009 | Some compact Home paths exist. Broad history/aggregation calls remain. [A07](findings.md#a07--timeline-read-budget-and-failures) · [A09](findings.md#a09--browser-history-reads) |
| TD-010 | Geometry deferral is present. Repeated Places computation remains. [A10](findings.md#a10--places-and-analytics-recomputation) |
| TD-011 | SQL event-load caps and cursor-based raw history exist. Spatial filtering after loading remains. [A10](findings.md#a10--places-and-analytics-recomputation) |
| TD-012 | Release validation includes Places and navigation browser checks. Real-device acceptance remains open. [Verification](verification.md) |
| TD-013 | Read-only overview, reconciliation and short cache exist. Full performance reads and the weight-target dependency remain. [A09](findings.md#a09--browser-history-reads) |
| TD-014 | Date-bounded Training reads exist for selected callers. Browser default and reference callers still use full analytics. [A09](findings.md#a09--browser-history-reads) |
| TD-015 | Date-aware repository exists. Browser history and Goals dependency remain. [A08](findings.md#a08--calendar-semantics-across-domains) · [A09](findings.md#a09--browser-history-reads) |
| TD-016 | Week/month presentation exists. Large-range behavior remains part of Places benchmarks. [A10](findings.md#a10--places-and-analytics-recomputation) |
| TD-017 | Place panels are extracted. The parent still coordinates filtering, views and requests. [A13](findings.md#a13--frontend-ownership) |
| TD-018 | OwnTracks configuration, sync and diagnostics exist. Guided iOS install/import and practical first-report acceptance remain device work. [Places reference](../../places.md) |
| TD-019 | Interactive day segments exist. Keep source/map/row selection and evidence semantics in acceptance for future changes. [Places timeline](https://github.com/api0404/dacho-me/blob/822120ddc169e0b625471576fad02d54af2ca1f7/client/src/features/places/PlacesTimeline.vue) |
| TD-020 | Reconstruction and freshness controls have synthetic coverage. Real-world Significant-mode inference and multi-device accuracy remain unmeasured here. [Places reference](../../places.md) |
| TD-021 | Typed Library modules exist alongside the retained DOM renderer. [A13](findings.md#a13--frontend-ownership) |
| TD-022 | Extracted components exist. High-change screens still own several workflows. [A13](findings.md#a13--frontend-ownership) · [A14](findings.md#a14--shared-contracts-and-rendering) |
| TD-023 | Superseded by checksummed PostgreSQL migrations through 0041. SQLite is retained for cutover tooling. [Migration inventory](https://github.com/api0404/dacho-me/tree/822120ddc169e0b625471576fad02d54af2ca1f7/server/migrations) |
| TD-024 | Maintenance mode, ledger validation and HTTPS/static probes exist. Reopened-route readiness and checkpoint retention remain. [A03](findings.md#a03--maintenance-artifact-retention) · [A04](findings.md#a04--promotion-readiness) |
| TD-025 | Superseded by native PostgreSQL reads and the shared Notion Command Inbox. Remote account cleanup is a separate acceptance item. [Notion retirement](../../notion-projection-retirement.md) |
| TD-026 | Zone search/category filters, filter sheet and fullscreen map are present. Retain mobile focus and geometry checks. [Places reference](../../places.md) |
| TD-027 | Occupancy remains a benchmark candidate. Compare cost and chronological forecast error on representative inputs before changing the model. [Forecast](https://github.com/api0404/dacho-me/blob/822120ddc169e0b625471576fad02d54af2ca1f7/server/src/domains/occupancy/forecast.ts) |
| TD-028 | Favicon is a separate small asset, with full-size artwork retained for social/web use. [Service worker](https://github.com/api0404/dacho-me/blob/822120ddc169e0b625471576fad02d54af2ca1f7/client/public/sw.js) |

The earlier route registry, typed Library transport, shared refresh and read-only Goals overview remain architectural assets. The PostgreSQL change supersedes the earlier rework document's Notion durability assumptions.
