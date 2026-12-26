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

## Replacing manual lessons

Keep manually created lesson events until the feed has been compared with them in
Google Calendar for at least one full week. Then delete the manual series. The
integration never changes or deletes events in other calendars.

## Behavior

- Imports the full WebUntis timetable, exams, open homework and Moodle calendar
  events. Cancelled and changed lessons keep their slot with a prefix. Special
  events without a subject use the title WebUntis gives them.
- Joins back-to-back periods of the same lesson into one block. Subjects and
  teachers show their WebUntis code unless you name them under "Names and exam
  color". Names apply when the feed is read, so saved items keep the codes.
- Google Calendar uses one color per subscribed calendar. "Put exams in their own
  calendar" moves exams from the main feed to a second link, `…/exams.ics`, that
  can have its own color.
- Checks each source every two hours. WebUntis covers 120 days ahead for exams
  and homework and about 12 weeks for the timetable. Moodle's standard export covers 60.
- A failed or unreadable response removes nothing. WebUntis views that a school
  disables are reported and keep their saved items. If only the first weeks of
  the timetable can be read, later saved lessons stay.
- Rejected credentials pause automatic checks until reconnection, so checks end
  by themselves once the school closes the account.
- Past items stay for a year. Disconnecting deletes that source's items.
- Times are read as Europe/Vienna.
- Lessons and exams mark time as busy. Cancelled lessons and deadlines do not.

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
3. Keep `0045-school.sql` and `0046-school-preferences.sql`, since applied migrations are checksummed. After that
   release is stable, add a migration with `DROP SCHEMA school CASCADE`.
