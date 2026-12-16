# Boostcamp synchronization

Connect Boostcamp in Settings → Integrations → Boostcamp. The connection is account scoped. The default automatic interval is 20 minutes, and **Sync now** starts a separate run. Imported workouts appear under Activity, Sessions, and Exercises.

The Python worker fetches and normalizes provider history. The server stores connections, leases, results, workout sessions and sets in PostgreSQL. The server passes credentials to the subprocess over stdin and stores refresh credentials encrypted with a key derived from the app secret. Preserve that secret when restoring a database.

The worker uses archived workout measurements when available, excludes skipped and unconfirmed sets, and records verified workout durations. Review provider and matching issues in Boostcamp sync diagnostics. Removing a connection stops future synchronization. Imported workouts remain available.

The release receiver creates the worker virtual environment from `worker/boostcamp-requirements.txt`. For local development, create `server/dist/worker/.boostcamp-venv` after building the server.
