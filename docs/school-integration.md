# School calendar (temporary)

Read-only WebUntis and Moodle import, published as a private calendar feed. It is
deliberately separate from the shared provider runtime because it will be removed
when school ends. Nothing else in dacho.me reads its data. It is not part of
Timeline, MCP, account JSON exports or `dev:sync`.

## Setup

Open Settings → Integrations → School calendar (administrators only).

- **WebUntis:** your name → Data access → show the QR code. Paste its `untis://`
  link or enter the server, school, user and key. This also works for accounts
  that use Microsoft sign-in. Only student accounts are supported.
- **Moodle:** Calendar → Import or export calendars → Export → all events → Get
  calendar URL. Paste the link.
- **Google Calendar:** on a computer, Other calendars → From URL, then paste the
  private link shown in Settings.

Google chooses its own refresh interval for subscribed calendars, often many
hours. Same-day lesson changes can arrive too late, so WebUntis stays the
authority for those.

## Behavior

- Imports exams, open homework, cancelled or changed lessons, and Moodle calendar
  events. Regular lessons are left out because they are already in the calendar.
- Checks each source every two hours. WebUntis covers 120 days ahead for exams
  and homework and 28 for lesson changes. Moodle's standard export covers 60.
- A failed or unreadable response removes nothing. WebUntis views that a school
  disables are reported and keep their saved items.
- Rejected credentials pause automatic checks until reconnection, so checks end
  by themselves once the school closes the account.
- Past items stay for 60 days. Disconnecting deletes that source's items.
- Times are read as Europe/Vienna.
- Only exams mark time as busy.

The credentials and feed token are encrypted at rest. The feed address is a
bearer credential. `infra/nginx/app.dacho.me.conf` disables access logging for
it; apply that configuration before connecting. Requests only use public HTTPS
addresses and do not follow redirects.

The WebUntis API is unofficial and may change. Request shapes were taken from the
MIT-licensed `JonasJoKuJonas/homeassistant-WebUntis` and `SchoolUtils/WebUntis`.

## Verification

Synthetic responses cover both readers, PostgreSQL storage, permissions, the feed
and the settings screen. A live school account, a real Moodle site and a Google
Calendar subscription have not been tested.

```bash
cd server && node --import ./test/bootstrap.mjs --test test/school.test.mjs
cd server && node --test test/postgres/school.pg.test.mjs
npm --prefix client run test:browser -- school-browser.mjs
```

## Removal

Disconnect both sources and unsubscribe in Google Calendar, then:

1. Delete `server/src/integrations/school/`, `SchoolSettings.vue`, the school
   tests and fixture, and this document.
2. Remove the school lines from `server/server.ts`, `server/src/hosts/main.ts`,
   `client/src/shared/settings.ts`, `SettingsPage.vue`, `navigation-smoke.mjs`
   and the nginx configuration. `git grep -i school` lists them.
3. Keep `0045-school.sql`, since applied migrations are checksummed. After that
   release is stable, add a migration with `DROP SCHEMA school CASCADE`.
