# Boostcamp on dacho.me

Open `/training` for the overview, program, sessions, and exercises. Sync status, manual sync, and the plan data source are under `/training/settings`. Set the Notion integration token in Account and the training log data source in Training settings. Use Boostcamp connection for the account login and Training sync for the automatic interval. Each account starts at 20 minutes and can choose a longer interval in whole minutes. **Sync now** is separate from the automatic interval. Credentials are scoped to the signed-in account. A database can have one configured writer. New connections default to the day they are first configured in Vienna. The existing owner keeps the original cutoff and sync state when the release is deployed.

A compatible Notion data source has `Eintrag` (title), `Datum` (date), `Trainingstag` (select with Limbs A, Limbs B, Torso A, Torso B), `Übung` (select), `Satznummer`, `Gewicht (kg)`, `Wiederholungen`, and `RIR` (number), and `Notiz` (rich text). Share the database with an integration with read, insert, and update access. The worker creates its two sync metadata properties when it first runs.

The site stores Notion tokens and Boostcamp refresh tokens encrypted in its database using a key derived from the site secret. Boostcamp passwords are used for sign-in only. Preserve the site secret in deploys and backups. The worker has private state per account and data source. It receives credentials via subprocess stdin.

The site service owns the scheduled and manual syncs. The [release workflow](release/README.md) preserves the production secret, database, and per-account sync state. The site's importer lives in `worker/syncworkouts`, with the subprocess entry point in `worker/boostcamp_site.py`. Use these files when changing the site sync.

The importer prefers valid archived measurements and falls back independently for weight and reps when needed. Archived pound values are converted to kilograms for this account. It excludes skipped sets and unconfirmed empty slots. When sync flags an issue, expand **Review sync issues** in Training settings. The panel shows the available workout date, exercise, set number, reason, and Notion link.

Analytics reads the full configured Notion log, including historical imports outside the live sync cutoff. Both databases must be shared with the Account Notion integration. The existing owner log defaults to the supplied plan data source. Other accounts choose an ID in Training settings. Reads cache for 90 seconds per account and source and refresh after successful sync.

Session targets reference the current dated plan only when the workout day and exercise resolve to one slot. Unknown RIR stays empty. Estimated 1RM uses logged barbell sets of 1–10 reps, without an RIR adjustment. Machine loads are comparable only on the same equipment and setup.

Workout duration comes from Boostcamp's recorded timer seconds in
`/api/data/sync/v3/pull`, joined to history by workout ID on every sync. It is
never inferred from finish timestamps, which can change when a workout is edited.
`Boostcamp-Quelle.duration_seconds` stores exact seconds on every set. The numeric
`Trainingsdauer (min)` property is populated on one stable row per workout, with
other rows empty, so Notion sums and averages count workouts once. Training shows
session durations and the past seven days' recorded time with coverage. Missing
durations stay unknown; a temporarily missing value retains a previous duration.
Malformed, duplicate, or paginated upstream duration responses stop the sync
before workout writes, rather than silently importing incomplete timing data.

For a duration-only historical backfill of existing rows, preview first and then
apply using the connected owner's private token directory:

```sh
PYTHONPATH=worker /path/to/boostcamp-venv/bin/python -B worker/backfill_workout_durations.py --state-directory /path/to/private-state
PYTHONPATH=worker /path/to/boostcamp-venv/bin/python -B worker/backfill_workout_durations.py --state-directory /path/to/private-state --apply
```

The backfill matches source workout IDs, adds the duration property, updates only
sync metadata and duration values, and saves the previous properties in a private
backup before writing. It creates no rows and leaves the automatic sync cutoff
unchanged. Repeating it after success should report zero rows to update.
