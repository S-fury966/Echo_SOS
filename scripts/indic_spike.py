"""Feasibility spike: AI4Bharat IndicConformer on CPU for Hindi / Kannada.

Loads ai4bharat/indic-conformer-600m-multilingual once (HF transformers +
trust_remote_code), then for each hi_/kn_ clip in samples/ decodes it to
16 kHz mono with the project's existing ffmpeg helper, runs CTC and RNNT
decoding on CPU, and prints a timing + transcript table.

This is a throwaway spike — it does NOT touch backend/app. Run with:

    HF_HUB_DISABLE_XET=1 PYTHONPATH=. uv run --extra indic python scripts/indic_spike.py

Notes:
  * The model is GATED on Hugging Face. First authenticate and accept the
    terms at https://huggingface.co/ai4bharat/indic-conformer-600m-multilingual
    then `huggingface-cli login` (or export HF_TOKEN=...).
  * English clips are skipped (this spike targets Indic languages).
"""

from __future__ import annotations

import time
from pathlib import Path

import numpy as np
import torch

# Reuse the project's ffmpeg decoder (does NOT import backend.app at package
# import time beyond the tiny stt module; no app/state is touched).
from backend.app.stt import SAMPLE_RATE, decode_audio

MODEL_ID = "ai4bharat/indic-conformer-600m-multilingual"
SAMPLES_DIR = Path(__file__).resolve().parent.parent / "samples"
AUDIO_EXTS = {".wav", ".mp3", ".m4a", ".ogg", ".flac", ".webm", ".opus"}
INDIC_HINTS = {"hi", "kn"}  # en is skipped


def hint_from_name(path: Path) -> str | None:
    prefix = path.stem.split("_", 1)[0].lower()
    return prefix if prefix in INDIC_HINTS else None


def load_waveform(path: Path) -> torch.Tensor:
    """ffmpeg -> float32 numpy 16 kHz mono -> torch tensor shape (1, T)."""
    audio = decode_audio(str(path))  # 1-D float32 @ 16 kHz (read-only buffer)
    # Copy so the tensor is writable (ffmpeg's buffer is read-only).
    return torch.from_numpy(np.array(audio, dtype=np.float32, copy=True)).unsqueeze(0)


def decode_with(model, wav: torch.Tensor, lang: str, strategy: str):
    """Run one decoding strategy; return (transcript, elapsed_s) or (error, None)."""
    start = time.perf_counter()
    try:
        out = model(wav, lang, strategy)
    except Exception as exc:  # noqa: BLE001 - spike: surface, don't crash
        return f"<{strategy} error: {exc}>", None
    elapsed = time.perf_counter() - start
    # Remote code may return a str or a list/tuple of strings.
    if isinstance(out, (list, tuple)):
        out = out[0] if out else ""
    return str(out).strip(), elapsed


def main() -> None:
    files = sorted(
        p for p in SAMPLES_DIR.glob("*")
        if p.suffix.lower() in AUDIO_EXTS and hint_from_name(p)
    )
    if not files:
        print(f"No hi_/kn_ audio files found in {SAMPLES_DIR}. Nothing to do.")
        return

    from transformers import AutoModel

    print(f"Loading {MODEL_ID} on CPU (first run downloads the gated model)...")
    t0 = time.perf_counter()
    model = AutoModel.from_pretrained(MODEL_ID, trust_remote_code=True)
    model.eval()
    load_s = time.perf_counter() - t0
    print(f"Model load time: {load_s:.2f}s\n")

    header = (
        f"{'filename':<22} {'lang':<4} {'dur_s':>7} "
        f"{'ctc_s':>7} {'ctc_rtf':>7}  {'rnnt_s':>7} {'rnnt_rtf':>8}"
    )
    print(header)
    print("-" * len(header))

    rows = []
    with torch.no_grad():
        for path in files:
            lang = hint_from_name(path)
            wav = load_waveform(path)
            dur = wav.shape[-1] / SAMPLE_RATE

            ctc_text, ctc_s = decode_with(model, wav, lang, "ctc")
            rnnt_text, rnnt_s = decode_with(model, wav, lang, "rnnt")

            ctc_rtf = ctc_s / dur if ctc_s else float("nan")
            rnnt_rtf = rnnt_s / dur if rnnt_s else float("nan")
            print(
                f"{path.name:<22} {lang:<4} {dur:>7.2f} "
                f"{(ctc_s or 0):>7.2f} {ctc_rtf:>7.2f}  "
                f"{(rnnt_s or 0):>7.2f} {rnnt_rtf:>8.2f}"
            )
            rows.append((path.name, lang, ctc_text, rnnt_text))

    print("\nTranscripts")
    print("-----------")
    for name, lang, ctc_text, rnnt_text in rows:
        print(f"\n{name} ({lang}):")
        print(f"  CTC : {ctc_text}")
        print(f"  RNNT: {rnnt_text}")


if __name__ == "__main__":
    main()
