"""Seed the running backend with 4 demo incidents around Bengaluru.

Lets you see the dashboard without recording audio. Uses only the standard
library plus httpx. Posts /api/alert (tier 0) then, for three of them,
/api/text (tier 1 + 2). All texts are ones the existing extraction rules
handle. Run the backend first, then:

    uv run python scripts/seed_demo.py            # defaults to localhost:8000
    BASE_URL=http://localhost:8000 uv run python scripts/seed_demo.py
"""

from __future__ import annotations

import os
import time

import httpx

BASE_URL = os.getenv("BASE_URL", "http://localhost:8000")

# (incident_id, lat, lon, language, text-or-None)
DEMOS = [
    # High-urgency fire, Kannada script.
    (
        "demo-fire-kn",
        12.9611,
        77.6387,
        "kn",
        "ಕಟ್ಟಡದಲ್ಲಿ ಬೆಂಕಿ ಹೊತ್ತಿಕೊಂಡಿದೆ ಇಬ್ಬರು ವ್ಯಕ್ತಿಗಳಿಗೆ ಗಾಯಗಳಾಗಿವೆ",
    ),
    # Road accident, Hindi (Devanagari).
    (
        "demo-accident-hi",
        12.9345,
        77.6101,
        "hi",
        "सड़क दुर्घटना हुई है दो लोग घायल हैं एक एम्बुलेंस भेजो",
    ),
    # Medical, English.
    (
        "demo-medical-en",
        12.9782,
        77.6408,
        "en",
        "My father had a heart attack and is unconscious, please send help",
    ),
    # Alert-only, no text (stays at tier 0).
    ("demo-alert-only", 12.9898, 77.5731, None, None),
]


def main() -> None:
    now = time.time()
    with httpx.Client(base_url=BASE_URL, timeout=10.0) as client:
        for incident_id, lat, lon, language, text in DEMOS:
            # Tier 0 alert.
            client.post(
                "/api/alert",
                json={
                    "incident_id": incident_id,
                    "lat": lat,
                    "lon": lon,
                    "device_id": f"seed-{incident_id}",
                    "created_at": now,
                    "seq": 1,
                },
            ).raise_for_status()
            print(f"alert  -> {incident_id}")

            # Tier 1 + 2 text (skip for the alert-only demo).
            if text is not None:
                client.post(
                    "/api/text",
                    json={
                        "incident_id": incident_id,
                        "device_id": f"seed-{incident_id}",
                        "text": text,
                        "language": language,
                        "seq": 2,
                        "created_at": now,
                        "lat": lat,
                        "lon": lon,
                    },
                ).raise_for_status()
                print(f"text   -> {incident_id} ({language})")

    print(f"\nSeeded {len(DEMOS)} incidents to {BASE_URL}. Open the dashboard.")


if __name__ == "__main__":
    main()
