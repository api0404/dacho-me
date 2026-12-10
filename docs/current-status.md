# Current implementation and release status

**Reviewed:** 2026-12-10 · source `cb5dc37`  
**Status:** source changes ahead of confirmed production deployment. This is a point-in-time checkpoint, not a live health endpoint.

## Release evidence

- Last confirmed production deployment in reviewed evidence: shared MCP revision `c41a029`, [run 48655243849](https://github.com/api0404/dacho-me/actions/runs/48655243849). Live Notion discovery, catalog lookup, training read, nutrition booking and cleanup verified in the acceptance record.
- Quick Add quantity-adjusted macros: `92b6b7a`, [checks 48655922211](https://github.com/api0404/dacho-me/actions/runs/48655922211) passed; deployment job skipped. Do not infer this revision is live.
- Journal: `8ee7497`, `436a670`, `3a47e6c`, fixes in `cb5dc37`. Migration 0022.
- Notion projection removal: `e286d53`, finalized migration 0023 in `cb5dc37`. No projection runtime, scheduler, APIs or UI remain in this source.
- Latest full run: [CI 48667420718](https://github.com/api0404/dacho-me/actions/runs/48667420718). Build successful, backend unit 59/59, PostgreSQL 36/36, client model 33/33. Journal browser, Files/Notion settings and retirement tests passed. Full check failed, package/deploy skipped.

## Previous blocking failures (fixture fixes in source; CI pending)

| Test | Evidence | Required follow-up |
| --- | --- | --- |
| client/tests/navigation-smoke.mjs:59 | Actual More menu contains Journal; expected list omits it | Update expected module-aware navigation contract |
| client/tests/goals-browser.mjs:278 | Unhandled GET /api/journal/prompts requests | Add explicit authorized empty-prompt fixture or intentionally disable Journal for this test account; keep strict unknown-request assertion |

Earlier duplicate migration version 0021 and shared date-control/cache-domain assertion failures were corrected in cb5dc37. The subsequent nutrition refresh change updates both browser fixtures without weakening strict assertions. Full rerun evidence is pending. The explicit `refreshMacros` option uses the shared nutrition edit service and includes a real PostgreSQL cross-transport regression; it does not automatically rewrite historical data.

## Roadmap at a glance

| Package | Source / acceptance state |
| --- | --- |
| 01–02 PostgreSQL | Core/privacy regressions verified; operational off-host restore remains open |
| 02A Off-host backup | Open P0; destination, setup and restore not verified |
| 03 Notion projection MVP | Superseded; removal awaiting deployment and remote cleanup |
| 04 Shared MCP / inbox | Production acceptance recorded; retirement pending |
| 05 Digital Activity bridge | Windows CI artifact; real-device installation open |
| 06–07 Digital Activity ingestion / UI | Production synthetic acceptance; physical two-device pilot open |
| 08–09 Journal | Implemented; targeted tests pass; full release and live MCP/device acceptance open |
| 10 iOS widgets | Planned |
| 11 Unified Timeline | Planned |
| 12 Semantic Analytics | Planned |

## Next release checklist

1. Correct both browser fixtures; rerun full checks without weakening assertions.
2. Close the operational backup gate (02A), or record explicit owner release decision and verified recovery preparation per existing release policy. Do not infer authorization from a request to update documentation.
3. Deploy through existing release process; verify migrations 0022 and 0023, Journal access/scopes and both MCP transports. Confirm Quick Add on the released UI.
4. Verify old projection APIs are unavailable and no sync jobs remain. Check MCP field/filter parity against the previous 15 projection kinds; retain remaining R6–R9 regression work.
5. Update existing Notion LLM Instructions and API Reference to use only the command transport; preserve personal conventions. Run the retirement script dry run, review output, then explicitly apply for the correct account. No remote deletion or cleanup has been executed by this documentation change.
6. Verify real-device Digital Activity and Journal usage; then proceed with widgets/timeline/semantic analytics as planned.

Links: [roadmap](roadmap/README.md) · [regression audit](postgresql-regression-audit.md) · [Notion retirement](notion-projection-retirement.md) · [Journal design](journal-design.md) · [off-host recovery](roadmap/02a-off-host-backups.md).
