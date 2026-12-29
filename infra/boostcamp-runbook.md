# Boostcamp synchronization

Connect Boostcamp in Settings → Integrations → Boostcamp. The connection is account scoped. The default automatic interval is 20 minutes, and **Sync now** starts a separate run. Imported workouts appear under Activity, Sessions, and Exercises.

The TypeScript adapter fetches and normalizes provider history directly through bounded HTTPS requests. The server stores connections, leases, results, workout sessions and sets in PostgreSQL and keeps refresh credentials encrypted with a key derived from the app secret. Preserve that secret when restoring a database.

The adapter uses archived workout measurements when available, excludes skipped and unconfirmed sets, and records verified workout durations. Boostcamp's `finished_at` is the start of a workout, so the end is that time plus the duration and stays unknown without one. Review provider and matching issues in Boostcamp sync diagnostics. Removing a connection stops future synchronization. Imported workouts remain available.

The release receiver installs Node dependencies only. Existing encrypted refresh credentials and normalized import IDs retain their established format.
