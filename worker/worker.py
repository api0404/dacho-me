"""Private, persistent JSON-lines worker. Started and bounded by Fastify."""
import json
import sys
import traceback
from engine import render

for line in sys.stdin:
    try:
        result = {"result": render(json.loads(line))}
    except (ValueError, OSError) as exc:
        result = {"error": str(exc)}
    except Exception:
        traceback.print_exc(file=sys.stderr)
        result = {"error": "Could not deform this contour. Check point placement and reduce the movement."}
    print(json.dumps(result, allow_nan=False), flush=True)
