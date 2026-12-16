"""Read-only, account-owner-only RENPHO transport. JSON over stdin/stdout."""
import json
import math
import sys
from contextlib import redirect_stdout
from datetime import datetime, timezone
from renpho import RenphoClient, RenphoAPIError

FIELDS = ("bmi", "bodyfat", "water", "muscle", "bmr", "visfat",
          "subfat", "protein", "bodyage", "fatFreeWeight")
MAX_ROWS = 10000

def number(value):
    if isinstance(value, bool) or value is None:
        return None
    try:
        n = float(value)
        return n if math.isfinite(n) else None
    except (TypeError, ValueError):
        return None

def normalize(row, owner):
    # The upstream selected-profile method filters records; independently
    # require the same identity and never accept foreign or unlabeled readings.
    if str(row.get("bUserId") or row.get("userId")) != owner:
        raise ValueError("foreign profile")
    ts = number(row.get("timeStamp") or row.get("time_stamp"))
    kg = number(row.get("weight"))
    if ts is None or kg is None or not 1 <= kg <= 1000:
        raise ValueError("invalid weight or timestamp")
    if ts > 1e12:
        ts /= 1000
    if not 946684800 <= ts <= datetime.now(timezone.utc).timestamp() + 300:
        raise ValueError("invalid timestamp")
    at = datetime.fromtimestamp(ts, timezone.utc).isoformat(timespec="milliseconds").replace("+00:00", "Z")
    metrics = {}
    for key in FIELDS:
        value = number(row.get(key))
        if value is not None and value > 0:
            metrics[key] = value
    record_id = row.get("id")
    return {"id": str(record_id)[:200] if record_id is not None else at,
            "at": at, "kg": kg, "metrics": metrics}

def execute(request):
    action = request["action"]
    if action == "login":
        client = RenphoClient(request["email"], request["password"], debug=False, timeout=(10, 25))
        try:
            client.login()
        except RenphoAPIError:
            return {"ok": False, "code": "auth_required"}
        owner = str(client.user_id)
        if not owner.isdecimal() or not client.token:
            return {"ok": False, "code": "invalid_response"}
        return {"ok": True, "accountId": owner, "token": client.token}
    owner = request["accountId"]
    client = RenphoClient.from_session({"token": request["token"], "user_id": owner}, expected_user_id=owner, debug=False, timeout=(10, 25))
    if client.token_expires_at is not None and client.token_expires_at <= datetime.now(timezone.utc).timestamp():
        return {"ok": False, "code": "auth_required"}
    if action == "verify":
        profiles = client.get_measurement_profiles()
        if not any(str(p.get("user_id")) == owner and p.get("is_account_owner") for p in profiles):
            return {"ok": False, "code": "account_mismatch"}
        return {"ok": True, "accountId": owner}
    if action != "pull":
        return {"ok": False, "code": "invalid_response"}
    rows = client.get_all_measurements(profile_user_id=owner, strict=True, max_workers=1)
    if len(rows) > MAX_ROWS:
        return {"ok": False, "code": "invalid_response"}
    return {"ok": True, "accountId": owner, "measurements": [normalize(row, owner) for row in rows]}

def main():
    try:
        request = json.loads(sys.stdin.read(65536))
        # Never pass library diagnostics or credential material to process logs.
        with redirect_stdout(sys.stderr):
            result = execute(request)
    except ValueError:
        result = {"ok": False, "code": "invalid_response"}
    except Exception:
        result = {"ok": False, "code": "unavailable"}
    print(json.dumps(result, allow_nan=False))

if __name__ == "__main__":
    main()
