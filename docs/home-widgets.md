# Home widget workspace

The registry groups Home widget definitions by module. Instance IDs are separate from widget types; configured strength, measurement and saved metric cards may be repeated. Legacy IDs, ordering, widths and visibility are restored. New cards are opt-in, except the existing Journal prompts which move into the layout. Gallery groups reflect module access. Data reads are shared across visible cards. Analytics saved queries remain browser-local, use the original saved range and show their latest observed value in the final page. Digital Activity is recorded desktop activity, not live presence. No data is presented as zero unless the source records it.

Cards use container queries and intrinsic height with equal-height grid neighbors. The existing weekly and gym detail cards can expand naturally; no fixed clipping height. Data coverage currently covers completed nutrition, weight, movement and observed training days. Quick food opens the existing idempotent food logging workflow; journal quick opens the existing composer. Current place uses the reported visit and evidence, not extrapolated live duration.

Verification: existing home model tests extended for repeated instances, legacy restoration and conditional reads. Browser layout and end-to-end CI must pass before merge.
