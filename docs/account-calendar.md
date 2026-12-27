# Account calendar

Settings → Account → Time zone is the authoritative account calendar, stored as `identity."user".calendar_timezone`. The browser reads it from account access; the server uses shared calendar primitives, including DST-aware day boundaries. Places and Digital Activity have no independent time zone setting. Legacy module settings payloads may still contain a timezone, but cannot change the account. Device provisioning does not modify the account calendar.

The stored name is always one that PostgreSQL knows. Browsers can report an outdated alias such as Asia/Calcutta, which the server stores under the database's name for the same zone.

Migration 0037 prefers an existing Places setting, then Digital Activity, then the Apple Health source zone, otherwise Europe/Vienna. Existing recorded day labels, UTC timestamps, journal references and reminder occurrences are not rewritten. Existing reminders in the previous account zone follow the new account zone prospectively; explicit historical reminder zones are preserved. Body entries store the wall-clock zone used when creating the timestamp. New Nutrition and Training entries use the account calendar.

Apple Health's immutable import zone is not an account preference: hourly aggregates cannot be arbitrarily rebucketed. Gym occupancy also uses the studio calendar. Analytics preserves source metadata and rejects incompatible source calendars rather than silently misaligning observations. Historical day-based records retain their original day labels rather than being recalculated after account changes.
