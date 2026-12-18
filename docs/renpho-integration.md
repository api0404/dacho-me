# RENPHO Cloud scale adapter (experimental)

Target: RENPHO Elis Aspire ES-WBE28, Wi-Fi mode after initial RENPHO Health pairing.
The native TypeScript adapter implements the read-only RENPHO cloud protocol previously supplied by renpho-py 1.3.4, with no BLE gateway or Apple Health forwarding. The original MIT notice is retained beside the adapter.

## Connection and data

Settings → Integrations → RENPHO. Sign in with email/password and explicitly
confirm that the account-owner profile is the desired subject. The adapter stores
no password; it returns an encrypted session token to the shared provider
connection store. The upstream authentication protocol is unofficial and may
invalidate the phone session. The first release intentionally does not rotate
a shared token automatically: reconnect when it expires or is revoked.
SSO-only accounts and linked family profiles are not supported in this candidate.

The server checks the owner ID and uses strict selected-profile collection;
foreign/unidentified records are rejected. The scheduler checks once an hour;
Sync now in Settings and pull-to-refresh on Weight in the installed mobile app
queue the existing provider connection, subject to cooldown. Weight also
reloads its saved measurements. The sync finishes in the background.
A valid empty history completes successfully with zero measurements and leaves
existing observations intact. A failed pull keeps the last successful import
summary. Settings shows a specific message for unreadable responses, invalid
measurements, incomplete history and records without a matching owner. Only
fixed diagnostic codes are recorded for failed runs.

Weight is written to body.weight_entries with the actual epoch measurement
time, account-local date and RENPHO source. Positive known body composition
fields are written to existing measurement sessions with separate RENPHO labels.
BMI, body fat, water, skeletal muscle percentage, BMR, visceral fat level,
subcutaneous fat, protein, body age and fat-free mass are mapped. Bone and
sinew/muscle mass are deferred because upstream display metadata disagrees on
units/meaning. Missing and zero optional values are not manufactured.
Body composition is an estimate and has a dedicated Body composition profile; imported scale metrics never become guided tape-measurement steps.
Stable owner/account/record/time receipts prevent repeated imports and
resurrection after deletion. An exact matching weight/time already recorded
locally is not duplicated. Source updates do not overwrite user edits.
Disconnect removes encrypted session credentials but preserves observations.
No schema migration is required. Existing weight and body API/MCP reads
include the new canonical records; list_integrations includes non-secret
RENPHO status when Weight is granted.

## Verification

Synthetic TypeScript transport and PostgreSQL import tests cover strict profile
selection, UTC measurement time, local midnight, estimates, and replay/deletion.
The Settings route and scheduled job are implementation candidates until full CI.
Do not declare ES-WBE28 production compatibility before completing the first
actual measurement, inspecting exact provider data and comparing all returned
values to the official app. Live login, session lifetime and multi-user behavior
remain unverified. Reference: https://github.com/ChocoTonic/renpho-py and
https://pypi.org/project/renpho-py/1.3.4/.
