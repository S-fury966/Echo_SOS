"""Mock SMS gateway: POST example messages to /api/sms-inbound.

Sends form-encoded requests shaped like an inbound SMS provider webhook
(fields `From` and `Body`), including one invalid message and one duplicate.
This does NOT talk to any real SMS provider.

Run against a running backend:

    PYTHONPATH=. uv run python scripts/simulate_sms.py
    # or point elsewhere:
    ECHOSOS_URL=http://localhost:8000 uv run python scripts/simulate_sms.py
"""

from __future__ import annotations

import json
import os
import urllib.error
import urllib.parse
import urllib.request

BASE = os.getenv("ECHOSOS_URL", "http://localhost:8000").rstrip("/")

# (label, From, Body)
MESSAGES = [
    ("accident (free text)", "+911234567890",
     "SOS K3F9 A 2 12.9063,77.5656 bike and lorry near bus stand"),
    ("medical, bleeding -> high", "+919876543210",
     "SOS BL33 M 1 12.9100,77.6000 patient is bleeding"),
    ("fire, lowercase, N=0 -> high (fire policy)", "+911112223334",
     "sos fire1 f 0 12.9000,77.5000"),
    ("3 injured -> high", "+915556667778",
     "SOS HX21 A 3 12.9500,77.5800"),
    ("INVALID (bad format)", "+910001112223",
     "SOS please send help now"),
    ("DUPLICATE of first", "+911234567890",
     "SOS K3F9 A 2 12.9063,77.5656 bike and lorry near bus stand"),
]


def post_form(path: str, fields: dict) -> tuple[int, str]:
    data = urllib.parse.urlencode(fields).encode()
    req = urllib.request.Request(f"{BASE}{path}", data=data, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=10) as r:
            return r.status, r.read().decode("utf-8", "replace").strip()
    except urllib.error.HTTPError as e:
        return e.code, e.read().decode("utf-8", "replace").strip()


def get_json(path: str):
    with urllib.request.urlopen(f"{BASE}{path}", timeout=10) as r:
        return json.loads(r.read().decode("utf-8"))


def main() -> None:
    print(f"Posting mock SMS to {BASE}/api/sms-inbound\n")
    for label, frm, body in MESSAGES:
        status, text = post_form("/api/sms-inbound", {"From": frm, "Body": body})
        print(f"[{status}] {label}")
        print(f"      From={frm}  Body={body!r}")
        print(f"      reply: {text}\n")

    print("=" * 64)
    print("Current incidents (GET /api/incidents):\n")
    incidents = get_json("/api/incidents")
    sms = [i for i in incidents if i.get("channel") == "sms"]
    print(f"{len(incidents)} incident(s) total, {len(sms)} via SMS:\n")
    for i in sms:
        print(
            f"  {i['incident_id']:<12} {i['incident_type']:<13} "
            f"injured={i['injured_count']}  urgency={i['urgency']}  "
            f"from={i['device_id']}"
        )
        print(f"      reason: {i.get('urgency_reason')}")
        print(f"      at: {i['lat']},{i['lon']}")


if __name__ == "__main__":
    main()
