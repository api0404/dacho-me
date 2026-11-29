import asyncio
from datetime import date, datetime, timedelta, tzinfo
import random
from urllib.parse import urlencode

from aiohttp import ClientConnectionError, ClientPayloadError, ClientResponseError
from boostcampapi import (
    BoostcampAPI, BoostcampAuthException, BoostcampEndpoints, LoginFailedException, RequestFailedException,
)

from .transport import APIError, HTTP, SyncError

RETRY_STATUSES = {408, 429, 500, 502, 503, 504}


class Boostcamp:
    def __init__(self):
        self.auth = HTTP("Boostcamp authentication")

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

    def history(self, refresh_token: str, timezone: tzinfo, save_refresh) -> dict:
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
        return validate_history(asyncio.run(self.fetch(api, int(offset.total_seconds() / 60))))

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
