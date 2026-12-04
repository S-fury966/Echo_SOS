"""Parse the EchoSOS low-bandwidth SMS format.

Standard message (must fit in 160 chars):

    SOS <code> <T> <N> <lat>,<lon>   [optional free text]

- <code>  4-8 letters/digits chosen by the phone (dedupe key).
- <T>      one letter: A accident, F fire, M medical, P police/crime.
- <N>      number of injured, 0-9 (0 means "unknown / none reported").
- <lat>,<lon>  decimal degrees.

parse_sms() is case-insensitive, tolerant of extra spaces, and returns None for
anything invalid (bad coordinates, unknown type letter, N out of range,
over-long message). No rules are duplicated here: the endpoint computes urgency
with the text pipeline's own classifier.
"""

from __future__ import annotations

import re
from typing import Optional

# T letter -> incident_type used everywhere else in the app.
TYPE_BY_LETTER = {
    "A": "road_accident",
    "F": "fire",
    "M": "medical",
    "P": "crime",
}

# Whole body length cap (standard portion is <=160; allow some free text, but
# reject an absurdly long message — "over-long free text").
MAX_BODY_LEN = 320

# One tolerant, case-insensitive regex. Extra whitespace between fields is fine.
# N is a single digit, so a multi-digit (out-of-range) count fails to match.
_SMS_RE = re.compile(
    r"^\s*SOS\s+([A-Za-z0-9]{4,8})\s+([AFMP])\s+([0-9])\s+"
    r"(-?\d+(?:\.\d+)?)\s*,\s*(-?\d+(?:\.\d+)?)"
    r"(?:\s+(.*\S))?\s*$",
    re.IGNORECASE | re.DOTALL,
)


def parse_sms(body: str) -> Optional[dict]:
    """Parse an SMS body into a field dict, or None if it is not a valid SOS."""
    if not body:
        return None
    if len(body) > MAX_BODY_LEN:
        return None

    m = _SMS_RE.match(body)
    if m is None:
        return None

    code, letter, n_str, lat_str, lon_str, free = m.groups()

    try:
        lat = float(lat_str)
        lon = float(lon_str)
    except ValueError:
        return None
    if not (-90.0 <= lat <= 90.0) or not (-180.0 <= lon <= 180.0):
        return None

    n = int(n_str)
    injured_count = n if n > 0 else None  # 0 -> "unknown / none reported"

    return {
        "code": code.upper(),
        "incident_type": TYPE_BY_LETTER[letter.upper()],
        "injured_count": injured_count,
        "lat": lat,
        "lon": lon,
        "text": (free or "").strip(),
    }


def mask_number(number: Optional[str]) -> str:
    """Mask a sender number, keeping only the last 2 digits visible."""
    if not number:
        return "unknown"
    s = str(number)
    total_digits = sum(c.isdigit() for c in s)
    seen = 0
    out = []
    for c in s:
        if c.isdigit():
            seen += 1
            out.append(c if seen > total_digits - 2 else "*")
        else:
            out.append(c)
    return "".join(out)
