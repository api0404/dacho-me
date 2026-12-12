import json
import random
import time
from http.client import HTTPException
from urllib.error import HTTPError, URLError
from urllib.request import HTTPRedirectHandler, Request, build_opener


class SyncError(Exception):
    pass


class APIError(SyncError):
    def __init__(self, service: str, status: int | None):
        self.status = status
        super().__init__(f"{service}: HTTP {status}" if status else f"{service}: network failure")


class NoRedirect(HTTPRedirectHandler):
    def redirect_request(self, *args, **kwargs):
        return None


class HTTP:
    def __init__(self, service: str, interval: float = 0):
        self.service = service
        self.interval = interval
        self.next_request = 0.0
        self.opener = build_opener(NoRedirect())

    def send(self, method, url, body=None, *, headers=None, retry=True, timeout=25, max_attempts=4):
        headers = dict(headers or {})
        if isinstance(body, dict):
            headers["Content-Type"] = "application/json"
            body = json.dumps(body, allow_nan=False).encode()
        request = Request(url, body, headers, method=method)
        for attempt in range(max_attempts):
            time.sleep(max(0, self.next_request - time.monotonic()))
            self.next_request = time.monotonic() + self.interval
            delay = 2**attempt + random.random()
            try:
                with self.opener.open(request, timeout=timeout) as response:
                    result = json.load(response)
                    if not isinstance(result, dict):
                        raise SyncError(f"{self.service}: unexpected response shape")
                    return result
            except HTTPError as error:
                status = error.code
                try:
                    delay = max(delay, int(error.headers.get("Retry-After", "0")))
                except ValueError:
                    pass
                error.close()
                if status == 429:
                    self.next_request = max(self.next_request, time.monotonic() + delay)
            except (URLError, OSError, HTTPException):
                status = None
            except (ValueError, UnicodeError):
                raise SyncError(f"{self.service}: invalid JSON response") from None
            if (not retry and status != 429) or attempt == max_attempts - 1:
                raise APIError(self.service, status) from None
            if status is not None and status not in (408, 429, 500, 502, 503, 504):
                raise APIError(self.service, status) from None
            if delay > 120:
                raise APIError(self.service, status) from None
            time.sleep(delay)
