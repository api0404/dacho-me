# iOS widgets
Current architecture: a shared Scriptable WidgetUI stylesheet and runtime, a generic widget data gateway over existing tracker read tools, and an account-owned library with revisioned configuration, script bodies, published versions and scoped device credentials.

Starter widgets: Nutrition, Gym Occupancy, Next Workout and Body Weight. Further widgets are configured and published through Studio/MCP without repository changes when their data is already available through permitted local read tools. See [design and migration](../ios-widgets-design.md) for the contract and cutover.

Candidate acceptance: build and regression checks, PostgreSQL migration, device-scope and binding-consent tests, exact projection and source-discovery tests, and physical iPhone Small/Medium rendering.

Hardening follow-up (audit A05/A06): shared active-account checks are part of the gateway; add explicit active credential limits, active-first device management and pinned draft/publication history. Lifecycle fixtures cover bans, verification, expired bans, quota replacement and older referenced versions. CI and physical acceptance remain separate; version storage retention is still open.

Paired-device follow-up (migration 0043): one universal loader, one-time pairing, independently scoped grants, per-widget development opt-in and a tabbed Studio. Existing credentials remain functional during transition. Regression checks cover code redemption, isolation, revocation and stable/development delivery. Hosted CI and real-device pairing/rendering must be verified separately; automatic secret rotation remains open.

Physical device troubleshooting: loader v1.1 adds stage-specific errors and recovery actions; loader v1.2 fixes HTTP 415 during pairing by assigning all headers at once. Physical iPhone pairing and all four starter widgets were confirmed on 2026-12-17 after the equivalent manual header fix (Small Training and Weight, Medium Gym and Nutrition). Repository CI and hosted delivery of v1.2 remain separate gates.

Rolling Places range follow-up (2026-12-22): `get_places_overview` supports relative inclusive calendar-day windows for gateway bindings without changing their approved arguments on each refresh. Added deterministic range, time zone, DST and invalid-input regression coverage in `server/test/places-range.test.mjs`. Hosted checks, deployed source discovery and physical widget rendering remain separate acceptance steps.

Parameterized place comparison follow-up (2026-12-22): optional `zoneNames` on `get_places_overview` returns the configured enabled zones in parameter order, including zero recorded visits, without altering unfiltered results. Regression coverage in `server/test/places-range.test.mjs` includes ordering, zero-duration, unknown, disabled and ambiguous zone selections. Hosted validation and physical widget rendering remain separate gates.
