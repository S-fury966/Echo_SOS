"""Manual WebSocket test for the dashboard feed.

One run shows the full broadcast sequence for an alert followed by a text
packet:

    snapshot  -> tier 0 update (alert)
              -> tier 1 update (raw text)
              -> tier 2 update (extraction)

Requires the server running on :8000 (see README "Run backend").
"""

import asyncio
import json
import time
import urllib.request

import websockets

WS_URL = "ws://localhost:8000/ws/dashboard"
BASE = "http://localhost:8000"


def _post(path: str, body: dict) -> None:
    """Fire-and-forget POST (runs in a thread so the event loop is free)."""
    data = json.dumps(body).encode()
    req = urllib.request.Request(
        BASE + path, data=data, headers={"Content-Type": "application/json"}
    )
    urllib.request.urlopen(req).read()


def _describe(msg: dict) -> str:
    inc = msg.get("incident", {})
    return (
        f"type={msg.get('type')} tier={inc.get('tier')} "
        f"text={inc.get('text')!r} incident_type={inc.get('incident_type')} "
        f"urgency={inc.get('urgency')} summary={inc.get('summary')!r}"
    )


async def main() -> None:
    incident_id = f"ws-demo-{int(time.time())}"

    async with websockets.connect(WS_URL) as ws:
        snapshot = json.loads(await ws.recv())
        print("SNAPSHOT:", json.dumps(snapshot, indent=2))

        # Tier 0: instant alert -> one broadcast.
        await asyncio.to_thread(_post, "/api/alert", {
            "incident_id": incident_id, "lat": 12.97, "lon": 77.59,
            "device_id": "dev-abc", "created_at": time.time(), "seq": 1,
        })

        # Tier 1 + Tier 2: text packet -> two broadcasts.
        await asyncio.to_thread(_post, "/api/text", {
            "incident_id": incident_id, "device_id": "dev-abc",
            "text": "accident aagide, ondu vyakti rakta barthide",
            "language": "kn", "seq": 2, "created_at": time.time(),
        })

        # Expect three broadcasts: tier 0, then tier 1, then tier 2.
        for label in ("TIER 0 UPDATE", "TIER 1 UPDATE", "TIER 2 UPDATE"):
            msg = json.loads(await ws.recv())
            print(f"{label}: {_describe(msg)}")


if __name__ == "__main__":
    asyncio.run(main())
