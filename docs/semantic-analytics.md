# Semantic analytics — initial backend contracts

Status: implementation candidate, pending CI and release verification.

Use the shared native MCP toolset or the Notion Command Inbox. Discover the live schemas using `describe_tools`; discover authorized metric IDs using `describe_metrics`. Existing `get_timeseries` and `compare_periods` remain unchanged.

## Tools

- `describe_metrics`: paginated, permission-filtered catalog with optional search.
- `explain_metric`: one definition by ID.
- `query_metrics`: up to eight metric expressions, inclusive date range, day/week/month or training-session grain, optional weekday grouping on day grain, paginated rows (maximum 50 per page).
- `correlate_metrics`: two expressions, Pearson and/or tie-aware Spearman; sample/exclusion counts, optional paginated pairs.

Each expression accepts metric, supported aggregation, typed filters, optional window (days and excludeCurrent), and lagDays (positive is earlier). A window is complete only if all expected daily observations are usable. Week/month grouping cannot currently use windows or lags. Session grain requires training read and explicit window/lag for ordinary daily metrics. Journal session alignment uses exactly one explicit workout reference. Different source calendar timezones are rejected rather than silently joined. Every result includes the resolved source range, latest observed date and usable anchor counts.

Example Notion envelope (replace exercise variant ID with one returned by `search_training_exercises`):

```json
{
  "action": "correlate_metrics",
  "requestId": "8a8af2d4-8cef-4ca5-a07a-f00c609b1d13",
  "input": {
    "x": {"metric":"nutrition.calories","aggregation":"avg","window":{"days":7,"excludeCurrent":true}},
    "y": {"metric":"training.estimated_1rm","filters":{"exerciseVariantId":"<discovered-id>"}},
    "grain":"training_session",
    "range":{"lastDays":90},
    "includePairs":true
  }
}
```

The catalog includes the original nine daily metrics, selected-food energy, retained goal completion counts, comparable exercise e1RM and volume, numeric body/Journal definitions, known place and travel time, unique digital active time, place/digital overlap, and observed hourly gym utilization (studio filter). No new storage or migrations. Reference fixtures cover prior-week nutrition, explicit single-workout Journal ratings, simultaneous-device deduplication and interval intersection. Source-specific range limits apply, including 31 days including lookback for digital, place and occupancy metrics. Missing or explicitly incomplete data are excluded; unknown completeness is reported separately. Digital and Places values represent observed/reconstructed coverage, not full-day totals. Occupancy averages observed hours equally and then observed days equally. Session IDs are returned only with training read permission. No raw GPS/device records, notes or arbitrary SQL.

Coefficients are null for fewer than three pairs or constant inputs. Fewer than 30 pairs are descriptive only. The API reports associations, not causes; no automatic discovery or inferential p-values yet.

Remaining work: additional grouping dimensions/filters and wider metric coverage (including historical goal progress, not reconstructed from current snapshots), representative query-cost benchmarks, automatic insight discovery and Explorer UI. See [roadmap 12](roadmap/12-semantic-analytics.md).
