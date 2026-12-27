# Sync Activity repair

The original was retrieved via the iCloud records API listed in `verification.json`.
The original plist, containing its credential, is deliberately not committed.
`fix_activity.py original.shortcut output.shortcut` rewrites that plist directly.

The 15-action workflow captures Current Date once, derives start-of-today minus
seven days and query end at capture plus one day, queries hourly Steps with Fill
Missing, formats each Repeat Item's Start Date as an explicit `HH:00:00` hour label
(with its UTC offset) and extracts its exact Value, combines Repeat Results
with newlines, and POSTs the unchanged JSON contract to
`https://dacho.me/api/activity/sync`. `capturedAt` uses the original capture.
There are no conditions, accumulated variables, date comparisons, rounding or
preview/debug actions. Configure the `x-api-key` header after importing: its
shipped value is `PASTE_YOUR_ACTIVITY_KEY_HERE`.

`Sync-Activity_unsigned.shortcut` preserves every original top-level metadata
field. The signed file is `server/templates/shortcuts/Sync-Activity.shortcut`.
HubSign returned a profile-0 AEA1 archive. `python-aea` verified its signature and
checksums using the embedded certificate's public key; a tampered copy was
rejected. Decoding the signed archive confirmed identical actions and metadata
except `WFWorkflowClientVersion`, which Apple's signing service normalized from
5203.0.1 to 1505.3. The certificate chain was verified with OpenSSL against Apple's
published Root CA G3. See hashes and the expiring download URL in
`verification.json`. Native Health execution still needs an iPhone.

The credential-free XML was signed with:

```sh
curl --fail --max-time 60 -A 'cherri/2.4.0' \
  -F 'shortcutName=Sync Activity' \
  -F 'shortcut=@Sync-Activity_unsigned.shortcut;type=application/xml' \
  https://hubsign.routinehub.services/sign -o 'Sync Activity.shortcut'
```

A local alternative on a Mac signed in to iCloud is:

```sh
shortcuts sign --mode anyone --input Sync-Activity_unsigned.shortcut --output 'Sync Activity.shortcut'
```

The backend validates future samples' timestamps, counts and hourly alignment,
then discards only zero-valued hours at or after capture. They create no day,
observations or coverage. Future nonzero values, pre-window zeros, malformed
values, conflicting observations, oversized input and other existing invalid
payloads remain errors. The temporary download returns HTTP 410 after its fixed
expiry and uses no-store headers.

The hour-label fix addresses Shortcuts returning an off-hour start date for an
hourly group. It changes date formatting only; no step rounding or backend
alignment coercion is introduced. Regression tests cover the reported line-7
error, valid hour labels, exact step counts and the repeated DST hour.

# Sleep Shortcuts

`python3 infra/shortcuts/build_sleep.py <directory>` writes three unsigned files that send
`closed`, `opened` or `alarm`. They split the pasted setup code at `|` into an address and a key and
POST `{"event": …}`. No address or key is embedded, so signing with HubSign as above shares nothing
private. The signed files are `server/templates/shortcuts/Sleep-*.shortcut`. After signing, unpack each
file with `python-aea`, verify its signature with the embedded certificate and compare the actions and
import questions with the unsigned build. Execution on an iPhone still needs a manual check.
