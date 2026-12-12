import asyncio
from datetime import date, datetime, timedelta, tzinfo
import random
import time
from urllib.parse import urlencode

from aiohttp import ClientConnectionError, ClientPayloadError, ClientResponseError
from boostcampapi import (
    BoostcampAPI, BoostcampAuthException, BoostcampEndpoints, LoginFailedException, RequestFailedException,
)

from .transport import APIError, HTTP, SyncError
from .program_audit import inspect_program_api
from .program_sync import read_program

RETRY_STATUSES = {408, 429, 500, 502, 503, 504}


class Boostcamp:
    def __init__(self):
        self.auth = HTTP("Boostcamp authentication")
        self.data = HTTP("Boostcamp")
        self.program_audit = None
        self.program_result = None
        self._program_pull = None
        self._sync_program = False

    def login(self, email: str, password: str) -> str:
        api = BoostcampAPI(timeout=25)
        try:
            asyncio.run(api.login(email, password, save_session=False))
        except LoginFailedException:
            raise SyncError("Boostcamp sign-in failed. Check your email, password, and connection.") from None
        # This pinned release exposes the refresh token only as an internal attribute.
        # Keep our restricted token file and avoid the client's pickle session store.
        token = api._refresh_token
        if not isinstance(token, str) or not token:
            raise SyncError("Boostcamp sign-in returned no refresh token")
        return token

    def history(self, refresh_token: str, timezone: tzinfo, save_refresh, probe_program=False, sync_program=False) -> dict:
        started = time.monotonic()
        self._sync_program = sync_program or probe_program
        self.program_result = None
        self._program_pull = None
        self.program_audit = None
        try:
            tokens = self.auth.send("POST", BoostcampEndpoints.FIREBASE_REFRESH_URL,
                urlencode({"grant_type": "refresh_token", "refresh_token": refresh_token}).encode(),
                headers={"Content-Type": "application/x-www-form-urlencoded"})
        except APIError as error:
            if error.status in (400, 401, 403):
                raise SyncError("Boostcamp refresh rejected. Run setup-boostcamp again.") from None
            raise
        identity = tokens.get("id_token")
        if not isinstance(identity, str) or not identity:
            raise SyncError("Boostcamp refresh returned no ID token")
        renewed = tokens.get("refresh_token")
        if isinstance(renewed, str) and renewed and renewed != refresh_token:
            save_refresh(renewed)
        offset = datetime.now(timezone).utcoffset() or timedelta()
        api = BoostcampAPI(token=identity, timeout=25)
        history = validate_history(asyncio.run(self.fetch(api, int(offset.total_seconds() / 60))))
        if any(history.values()):
            durations = self.durations(identity)
            for workouts in history.values():
                for workout in workouts:
                    source_id = str(workout.get("id", ""))
                    if source_id in durations:
                        workout["duration_seconds"] = durations[source_id]
        if self._sync_program and time.monotonic() - started < 540:
            # Optional discovery must never abort a valid history import.
            try:
                audit = inspect_program_api(self.data, identity, int(offset.total_seconds() / 60), self._program_pull,
                    on_home=lambda home: setattr(self, "program_result", read_program(self._program_pull, home)),
                    discovery=probe_program)
                if probe_program:
                    self.program_audit = audit
            except (SyncError, ValueError, TypeError, KeyError, OSError):
                self.program_audit = None
            finally:
                self._program_pull = None
        self._program_pull = None
        return history

    def durations(self, identity: str) -> dict[str, int]:
        result = self.data.send("POST", "https://newapi.boostcamp.app/api/data/sync/v3/pull", {},
            headers={"Authorization": f"Bearer {identity}", "Origin": "https://www.boostcamp.app",
                     "Referer": "https://www.boostcamp.app/", "User-Agent": "Mozilla/5.0"})
        durations = validate_durations(result)
        if self._sync_program:
            self._program_pull = result
        return durations

    @staticmethod
    async def fetch(api: BoostcampAPI, offset: int) -> dict:
        for attempt in range(4):
            try:
                return await api.get_training_history(timezone_offset=offset)
            except BoostcampAuthException:
                raise SyncError("Boostcamp rejected a fresh ID token. Check sign-in and upstream API compatibility.") from None
            except (RequestFailedException, ClientResponseError, ClientConnectionError, ClientPayloadError, TimeoutError) as error:
                cause = error.__cause__ if isinstance(error, RequestFailedException) else error
                status = cause.status if isinstance(cause, ClientResponseError) else None
                if status in (401, 403):
                    raise SyncError("Boostcamp rejected a fresh ID token. Check sign-in and upstream API compatibility.") from None
                transient = status in RETRY_STATUSES or isinstance(cause, (ClientConnectionError, ClientPayloadError, TimeoutError))
                if not transient:
                    if status:
                        raise APIError("Boostcamp", status) from None
                    raise SyncError("Boostcamp client could not read training history") from None
                if attempt == 3:
                    raise APIError("Boostcamp", status) from None
                delay = 2**attempt + random.random()
                if isinstance(cause, ClientResponseError) and cause.headers:
                    try:
                        delay = max(delay, int(cause.headers.get("Retry-After", "0")))
                    except ValueError:
                        pass
                if delay > 120:
                    raise APIError("Boostcamp", status) from None
                await asyncio.sleep(delay)


def validate_history(result: dict) -> dict:
    if not isinstance(result, dict):
        raise SyncError("Boostcamp history response is missing its date-grouped data")
    grouped = result.get("data")
    if not isinstance(grouped, dict) or result.get("success") is False or result.get("error"):
        raise SyncError("Boostcamp history response is missing its date-grouped data")
    for key, workouts in grouped.items():
        try:
            date.fromisoformat(key)
        except (TypeError, ValueError):
            raise SyncError("Boostcamp returned an invalid history date") from None
        if not isinstance(workouts, list) or any(not isinstance(w, dict) for w in workouts):
            raise SyncError("Boostcamp returned an invalid workout list")
    return grouped


def duration_seconds(value) -> int | None:
    # Workout timer seconds, never a timestamp difference or a timed exercise set.
    return value if type(value) is int and value > 0 else None


def validate_durations(result: dict) -> dict[str, int]:
    try:
        section = result["data"]["paged"]["program_workout_log"]
        rows = section["updated"]
        if type(section["hasMore"]) is not bool or not isinstance(rows, list):
            raise ValueError
        if section["hasMore"]:
            # The upstream cursor contract is undocumented. Do not silently truncate
            # or overwrite previously recorded durations with incomplete results.
            raise SyncError("Boostcamp returned paginated duration history; refusing an incomplete sync")
        durations = {}
        seen = set()
        for row in rows:
            if not isinstance(row, dict):
                raise ValueError
            identity = row.get("id")
            if not isinstance(identity, str) or not identity or identity in seen:
                raise ValueError
            seen.add(identity)
            seconds = duration_seconds(row.get("duration"))
            if row.get("status") == "done" and seconds is not None:
                durations[identity] = seconds
        return durations
    except (KeyError, TypeError, ValueError):
        raise SyncError("Boostcamp returned invalid duration history") from None
