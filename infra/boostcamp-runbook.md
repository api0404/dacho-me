# Boostcamp on dacho.me

Open `/training` for the overview, program, sessions, and exercises. Sync status, manual sync, and the plan data source are under `/training/settings`. In Account, use Notion connection for the integration token and training log data source ID, Boostcamp connection for the account login, and Training sync for the automatic sync interval. Each account starts at 20 minutes and can choose a longer interval in whole minutes. **Sync now** is separate from the automatic interval. Credentials are scoped to the signed-in account. A database can have one configured writer. New connections default to the day they are first configured in Vienna. The existing owner keeps the original cutoff and sync state when the release is deployed.

A compatible Notion data source has `Eintrag` (title), `Datum` (date), `Trainingstag` (select with Limbs A, Limbs B, Torso A, Torso B), `Übung` (select), `Satznummer`, `Gewicht (kg)`, `Wiederholungen`, and `RIR` (number), and `Notiz` (rich text). Share the database with an integration with read, insert, and update access. The worker creates its two sync metadata properties when it first runs.

The site stores Notion tokens and Boostcamp refresh tokens encrypted in its database using a key derived from the site secret. Boostcamp passwords are used for sign-in only. Preserve the site secret in deploys and backups. The worker has private state per account and data source. It receives credentials via subprocess stdin.

The scoped deploy script installs the tested release, reloads nginx and dacho.me, and adopts the existing VPS sync for the verified account matching `ADMIN_EMAIL`. It stops the standalone timer before adoption and removes its timer and service units from the user manager after adoption succeeds. It keeps the original sync state and archived unit files for recovery, and restores the standalone units and their prior timer state if deployment fails. It requires sudo because the site service, nginx config, runtime, and static web root are root-owned.

For future development, the Python engine used by dacho.me is in `worker/syncworkouts`. Keep it in step with `~/apps/boostcamp-notion-sync/syncworkouts` when modifying that engine.
Analytics reads the full configured Notion log, including historical imports outside the live sync cutoff. Both databases must be shared with the Account Notion integration. The existing owner log defaults to the supplied plan data source. Other accounts choose an ID in Training settings. Reads cache for 90 seconds per account and source and refresh after successful sync.

Session targets reference the current dated plan only when the workout day and exercise resolve to one slot. Unknown RIR stays empty. Estimated 1RM uses logged barbell sets of 1–10 reps, without an RIR adjustment. Machine loads are comparable only on the same equipment and setup.

