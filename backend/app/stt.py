"""Speech-to-text service.

A tiny provider interface so the backend is not tied to one STT engine, plus
a local, free implementation on top of faster-whisper. The model is loaded
lazily and kept as a module-level singleton, so only the first call pays the
cold-start cost.

Nothing here is wired into /api/text yet; it is exercised by the
/api/transcribe endpoint and scripts/stt_test.py.
"""

from __future__ import annotations

import importlib.util
import logging
import os
import subprocess
import threading
import time
from typing import Optional

import httpx
import numpy as np
from dotenv import load_dotenv
from pydantic import BaseModel

load_dotenv()  # read .env (WHISPER_MODEL / WHISPER_COMPUTE / WHISPER_BEAM / SARVAM_*)

logger = logging.getLogger("echosos.stt")

# Whisper expects mono float32 PCM at 16 kHz.
SAMPLE_RATE = 16000

# Sarvam cloud STT.
SARVAM_STT_URL = "https://api.sarvam.ai/speech-to-text"
SARVAM_TIMEOUT_S = 30.0  # REST caps audio at 30 s; match the network timeout.
# Our short language hints -> Sarvam's BCP-47 codes.
SARVAM_LANG_MAP = {"en": "en-IN", "hi": "hi-IN", "kn": "kn-IN"}
# Reverse, to report a friendly short language back in SttResult.
_SARVAM_LANG_REVERSE = {v: k for k, v in SARVAM_LANG_MAP.items()}

# AI4Bharat IndicConformer (local, CPU).
INDIC_MODEL_ID = "ai4bharat/indic-conformer-600m-multilingual"
INDIC_SUPPORTED = ("hi", "kn")  # this model path is used only for Indic langs


def indic_extra_installed() -> bool:
    """True if the optional 'indic' extra (torch + transformers) is importable."""
    return (
        importlib.util.find_spec("torch") is not None
        and importlib.util.find_spec("transformers") is not None
    )


def decode_audio(audio_path: str) -> np.ndarray:
    """Decode any audio file to a mono 16 kHz float32 numpy array via ffmpeg.

    We decode ourselves instead of letting faster-whisper call PyAV, because
    newer PyAV dropped the `metadata_errors` kwarg that faster-whisper's
    bundled decode path still passes. ffmpeg handles wav/m4a/mp3/ogg/webm/opus.

    Raises ValueError (with ffmpeg's stderr) if ffmpeg is missing, exits
    non-zero, or produces no samples — so callers can map it to HTTP 400.
    """
    cmd = [
        "ffmpeg",
        "-nostdin",
        "-i", audio_path,
        "-f", "f32le",   # raw 32-bit float little-endian PCM
        "-ac", "1",      # mono
        "-ar", str(SAMPLE_RATE),
        "-",             # write to stdout
    ]
    try:
        proc = subprocess.run(cmd, capture_output=True, check=False)
    except FileNotFoundError as exc:
        raise ValueError(f"ffmpeg not found: {exc}") from exc

    if proc.returncode != 0:
        stderr = proc.stderr.decode("utf-8", "replace").strip()
        raise ValueError(f"ffmpeg failed to decode audio: {stderr}")

    audio = np.frombuffer(proc.stdout, dtype=np.float32)
    if audio.size == 0:
        stderr = proc.stderr.decode("utf-8", "replace").strip()
        raise ValueError(f"ffmpeg produced no audio samples: {stderr}")

    return audio


def audio_duration_s(audio_path: str) -> float:
    """Audio length in seconds, measured with the ffmpeg decode helper.

    Best-effort: used to populate SttResult.duration_s / the real-time factor
    for providers (like Sarvam) that do not return a duration.
    """
    return len(decode_audio(audio_path)) / SAMPLE_RATE


class SttResult(BaseModel):
    """Outcome of a single transcription."""

    text: str
    language: str  # detected, or the hint that was supplied
    duration_s: float  # length of the audio
    elapsed_s: float  # wall-clock processing time
    provider: str
    model: str


class SttProvider:
    """Interface every STT backend implements."""

    def transcribe(self, audio_path: str, language: Optional[str]) -> SttResult:
        raise NotImplementedError

    def warmup(self) -> None:
        """Optional: preload resources so the first transcribe is fast."""
        return None


class FasterWhisperProvider(SttProvider):
    """Local transcription via faster-whisper (CTranslate2, CPU)."""

    def __init__(self) -> None:
        # Settings come from the environment so the same code runs any size.
        self.model_size: str = os.getenv("WHISPER_MODEL", "small")
        self.compute_type: str = os.getenv("WHISPER_COMPUTE", "int8")
        self.beam_size: int = int(os.getenv("WHISPER_BEAM", "1"))
        self.device: str = "cpu"
        self._model = None  # loaded lazily on first use

    def _ensure_model(self):
        """Load and cache the model on first use (keeps it warm after that)."""
        if self._model is None:
            # Imported here so importing this module never triggers the (heavy)
            # faster-whisper import or a model download.
            from faster_whisper import WhisperModel

            self._model = WhisperModel(
                self.model_size,
                device=self.device,
                compute_type=self.compute_type,
            )
        return self._model

    def warmup(self) -> None:
        """Load the model now (called on startup in a background thread)."""
        self._ensure_model()

    def transcribe(self, audio_path: str, language: Optional[str]) -> SttResult:
        model = self._ensure_model()

        # Decode with system ffmpeg into a numpy array (see decode_audio).
        audio = decode_audio(audio_path)
        duration_s = len(audio) / SAMPLE_RATE

        # Only constrain the language when a hint was given; else auto-detect.
        kwargs = {"beam_size": self.beam_size, "vad_filter": True}
        if language:
            kwargs["language"] = language

        start = time.perf_counter()
        # Pass the decoded array, not the path, so PyAV is never invoked.
        segments, info = model.transcribe(audio, **kwargs)
        # Segments are generated lazily; join to force full decoding.
        text = "".join(seg.text for seg in segments).strip()
        elapsed_s = time.perf_counter() - start

        return SttResult(
            text=text,
            language=language or info.language,
            duration_s=duration_s,
            elapsed_s=elapsed_s,
            provider="faster-whisper",
            model=self.model_size,
        )


class IndicConformerProvider(SttProvider):
    """Local transcription via AI4Bharat IndicConformer-600M (CPU).

    torch/transformers are imported lazily so the app still starts without the
    optional 'indic' extra installed; a clear error is raised only on use.
    Supports Hindi (hi) and Kannada (kn) only. Loaded once (singleton); every
    inference runs under torch.inference_mode() and is serialized with a lock
    so concurrent requests are safe.
    """

    def __init__(self) -> None:
        self.model_name = "indic-conformer-600m"
        self.decoder = os.getenv("INDIC_DECODER", "rnnt").strip().lower()
        if self.decoder not in ("rnnt", "ctc"):
            logger.warning("indic: invalid INDIC_DECODER %r; using 'rnnt'", self.decoder)
            self.decoder = "rnnt"
        self.revision = os.getenv("INDIC_REVISION") or None
        self._model = None
        self._lock = threading.Lock()  # serializes inference
        self._load_lock = threading.Lock()  # serializes one-time model loading

    def _ensure_model(self):
        """Load the gated HF model once; raise clearly if the extra is missing.

        Uses double-checked locking so a request thread and the background
        warm-up thread never call from_pretrained concurrently (which races).
        """
        if self._model is None:
            if not indic_extra_installed():
                raise RuntimeError(
                    "IndicConformer needs the 'indic' extra (torch + transformers). "
                    "Install it with: uv sync --extra indic"
                )
            with self._load_lock:
                if self._model is None:  # re-check after acquiring the lock
                    import torch
                    from transformers import AutoModel

                    threads = os.getenv("TORCH_THREADS")
                    if threads:
                        torch.set_num_threads(int(threads))

                    kwargs = {"trust_remote_code": True}
                    if self.revision:
                        kwargs["revision"] = self.revision
                    model = AutoModel.from_pretrained(INDIC_MODEL_ID, **kwargs)
                    model.eval()
                    self._model = model
        return self._model

    def warmup(self) -> None:
        """Run one second of silence so the first real request is fast.

        Self-skips (with a log line) when the 'indic' extra is not installed,
        so it is safe to call unconditionally from the startup thread.
        """
        if not indic_extra_installed():
            logger.info("indic: 'indic' extra not installed; skipping warm-up")
            return
        model = self._ensure_model()
        import torch

        silence = torch.zeros(1, SAMPLE_RATE, dtype=torch.float32)
        with self._lock, torch.inference_mode():
            model(silence, "hi", self.decoder)
        logger.info("indic: warm-up complete (decoder=%s)", self.decoder)

    def transcribe(self, audio_path: str, language: Optional[str]) -> SttResult:
        if language not in INDIC_SUPPORTED:
            raise ValueError(
                f"IndicConformer supports only {INDIC_SUPPORTED}; got {language!r}."
            )
        model = self._ensure_model()
        import numpy as _np
        import torch

        audio = decode_audio(audio_path)  # read-only float32 @ 16 kHz
        duration_s = len(audio) / SAMPLE_RATE
        wav = torch.from_numpy(
            _np.array(audio, dtype=_np.float32, copy=True)
        ).unsqueeze(0)  # shape (1, T)

        start = time.perf_counter()
        with self._lock, torch.inference_mode():
            out = model(wav, language, self.decoder)
        elapsed_s = time.perf_counter() - start

        # Remote code may return a str or a list/tuple of strings.
        if isinstance(out, (list, tuple)):
            out = out[0] if out else ""
        text = str(out).strip()

        return SttResult(
            text=text,
            language=language,
            duration_s=duration_s,
            elapsed_s=elapsed_s,
            provider="indic",
            model=self.model_name,
        )


class SarvamProvider(SttProvider):
    """Cloud transcription via Sarvam AI (REST, saaras:v3).

    Sends the audio file as-is (Sarvam accepts wav/mp3/m4a/ogg/webm/opus, so no
    ffmpeg conversion is needed); ffmpeg is used only to measure duration.
    """

    def __init__(self) -> None:
        self.model = "saaras:v3"

    def _api_key(self) -> str:
        key = os.getenv("SARVAM_API_KEY")
        if not key:
            raise ValueError(
                "SARVAM_API_KEY is not set; cannot use the Sarvam STT provider."
            )
        return key

    def transcribe(self, audio_path: str, language: Optional[str]) -> SttResult:
        key = self._api_key()
        # Map hint -> BCP-47; no hint -> let Sarvam auto-detect ("unknown").
        language_code = SARVAM_LANG_MAP.get(language, "unknown") if language else "unknown"

        data = {"model": self.model, "mode": "transcribe", "language_code": language_code}
        filename = os.path.basename(audio_path) or "audio"

        start = time.perf_counter()
        try:
            with open(audio_path, "rb") as fh:
                resp = httpx.post(
                    SARVAM_STT_URL,
                    headers={"api-subscription-key": key},  # key never logged
                    data=data,
                    files={"file": (filename, fh, "application/octet-stream")},
                    timeout=SARVAM_TIMEOUT_S,
                )
        except httpx.TimeoutException as exc:
            raise ValueError(
                f"Sarvam request timed out after {SARVAM_TIMEOUT_S:.0f}s: {exc}"
            ) from exc
        except httpx.HTTPError as exc:
            raise ValueError(f"Sarvam request failed: {exc}") from exc
        elapsed_s = time.perf_counter() - start

        if resp.status_code != 200:
            raise ValueError(
                f"Sarvam API error {resp.status_code}: {resp.text}"
            )

        body = resp.json()
        text = (body.get("transcript") or "").strip()
        detected = body.get("language_code")  # may be null
        # Prefer our short code: the hint, the detected BCP-47 shortened, else raw.
        short = language or _SARVAM_LANG_REVERSE.get(detected, detected) or "unknown"

        return SttResult(
            text=text,
            language=short,
            duration_s=audio_duration_s(audio_path),
            elapsed_s=elapsed_s,
            provider="sarvam",
            model=self.model,
        )


class AutoProvider(SttProvider):
    """Route by language:

      * hint hi / kn        -> IndicConformer, falling back to Whisper if it
                               fails or the extra is not installed.
      * hint en             -> Whisper.
      * no hint             -> Whisper first; if it detects hi or kn, re-run
                               with IndicConformer and return that result.

    Logs which provider actually handled each request. (Sarvam stays available
    via STT_PROVIDER=sarvam but is not part of auto routing any more.)
    """

    def __init__(self) -> None:
        self.whisper = FasterWhisperProvider()
        self.indic = IndicConformerProvider()
        self.sarvam = SarvamProvider()  # kept available; not used by auto routing

    def warmup(self) -> None:
        # Warm the local Whisper model, and Indic too (self-skips if the extra
        # is not installed) since auto mode may route to it.
        self.whisper.warmup()
        self.indic.warmup()

    def _indic_or_whisper(self, audio_path: str, language: str) -> SttResult:
        """Try IndicConformer for hi/kn; fall back to Whisper on any failure."""
        try:
            result = self.indic.transcribe(audio_path, language)
            logger.info("auto: %s handled by indic", language)
            return result
        except Exception as exc:  # noqa: BLE001 - fall back to local Whisper
            logger.warning(
                "auto: indic failed for %s (%s); falling back to whisper",
                language, exc,
            )
            result = self.whisper.transcribe(audio_path, language)
            logger.info("auto: %s handled by whisper (fallback)", language)
            return result

    def transcribe(self, audio_path: str, language: Optional[str]) -> SttResult:
        if language in ("hi", "kn"):
            return self._indic_or_whisper(audio_path, language)

        if language == "en":
            result = self.whisper.transcribe(audio_path, "en")
            logger.info("auto: en handled by whisper")
            return result

        # No hint: let Whisper detect the language first.
        result = self.whisper.transcribe(audio_path, None)
        detected = result.language
        logger.info("auto: no-hint handled by whisper (detected %s)", detected)
        if detected in ("hi", "kn"):
            logger.info("auto: detected %s -> re-running with indic", detected)
            return self._indic_or_whisper(audio_path, detected)
        return result


# One cached instance per provider kind so warm models stay warm.
_providers: dict[str, SttProvider] = {}

_BUILDERS = {
    "whisper": FasterWhisperProvider,
    "sarvam": SarvamProvider,
    "indic": IndicConformerProvider,
    "auto": AutoProvider,
}


def build_provider(name: str) -> SttProvider:
    """Construct a provider by name ('whisper' | 'sarvam' | 'indic' | 'auto')."""
    try:
        return _BUILDERS[name]()
    except KeyError:
        raise ValueError(
            f"Unknown STT_PROVIDER {name!r}; expected one of {sorted(_BUILDERS)}."
        )


def get_provider() -> SttProvider:
    """Return the shared provider selected by the STT_PROVIDER env var."""
    name = os.getenv("STT_PROVIDER", "auto").strip().lower()
    if name not in _providers:
        _providers[name] = build_provider(name)
    return _providers[name]
