"""Tier 3: local storage of uploaded voice clips so responders can replay them.

Recordings are written to backend/data/audio/<incident_id>.<ext> only when the
STORE_AUDIO env var is "1" (the default). incident_id is strictly validated
before it ever touches a file path, to prevent path traversal.
"""

from __future__ import annotations

import os
import re
from pathlib import Path
from typing import Optional

# backend/data/audio (this file lives in backend/app/).
AUDIO_DIR = Path(__file__).resolve().parent.parent / "data" / "audio"

# Strict: letters, digits, dash, underscore, 1..64 chars. No dots or slashes,
# so "../x", "a/b" and "" are all rejected.
INCIDENT_ID_RE = re.compile(r"^[A-Za-z0-9_-]{1,64}$")

# Reject uploads larger than this (bytes).
MAX_UPLOAD_BYTES = 2 * 1024 * 1024  # 2 MB

ALLOWED_EXTS = {"webm", "ogg", "mp4", "m4a", "wav"}

# Content-type -> stored extension (first token only; params stripped).
_EXT_BY_CONTENT_TYPE = {
    "audio/webm": "webm",
    "video/webm": "webm",
    "audio/ogg": "ogg",
    "application/ogg": "ogg",
    "audio/mp4": "mp4",
    "video/mp4": "mp4",
    "audio/m4a": "m4a",
    "audio/x-m4a": "m4a",
    "audio/wav": "wav",
    "audio/x-wav": "wav",
    "audio/wave": "wav",
}

# Stored extension -> media type served back by GET /api/audio.
_MEDIA_TYPE_BY_EXT = {
    "webm": "audio/webm",
    "ogg": "audio/ogg",
    "mp4": "audio/mp4",
    "m4a": "audio/mp4",
    "wav": "audio/wav",
}


def valid_incident_id(incident_id: str) -> bool:
    """True if incident_id is safe to use as a filename component."""
    return bool(INCIDENT_ID_RE.match(incident_id or ""))


def store_enabled() -> bool:
    """Whether uploaded audio should be persisted (env STORE_AUDIO, default on)."""
    return os.getenv("STORE_AUDIO", "1") == "1"


def ext_from_upload(filename: Optional[str], content_type: Optional[str]) -> str:
    """Pick a stored extension from the filename, else the content type."""
    if filename:
        ext = os.path.splitext(filename)[1].lstrip(".").lower()
        if ext in ALLOWED_EXTS:
            return ext
    if content_type:
        ct = content_type.split(";", 1)[0].strip().lower()
        if ct in _EXT_BY_CONTENT_TYPE:
            return _EXT_BY_CONTENT_TYPE[ct]
    return "webm"  # sane default for the phone recorder


def media_type_for(path: Path) -> str:
    """Media type for a stored file, by its extension."""
    ext = path.suffix.lstrip(".").lower()
    return _MEDIA_TYPE_BY_EXT.get(ext, "application/octet-stream")


def save_audio(
    incident_id: str, contents: bytes, filename: Optional[str],
    content_type: Optional[str],
) -> tuple[Path, str]:
    """Save `contents` for incident_id, overwriting. Returns (path, media_type).

    Caller must have validated incident_id already.
    """
    ext = ext_from_upload(filename, content_type)
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    # Any stale copy under a different extension would shadow this one on read.
    for other in ALLOWED_EXTS:
        if other != ext:
            stale = AUDIO_DIR / f"{incident_id}.{other}"
            if stale.exists():
                stale.unlink()
    path = AUDIO_DIR / f"{incident_id}.{ext}"
    path.write_bytes(contents)
    return path, _MEDIA_TYPE_BY_EXT.get(ext, "application/octet-stream")


def find_audio(incident_id: str) -> Optional[Path]:
    """Return the stored file for incident_id, or None. Caller validates the id."""
    for ext in ALLOWED_EXTS:
        p = AUDIO_DIR / f"{incident_id}.{ext}"
        if p.exists():
            return p
    return None


def delete_audio(incident_id: str) -> bool:
    """Remove any stored audio clip for incident_id. Caller validates the id."""
    removed = False
    for ext in ALLOWED_EXTS:
        p = AUDIO_DIR / f"{incident_id}.{ext}"
        if p.exists():
            p.unlink()
            removed = True
    return removed
