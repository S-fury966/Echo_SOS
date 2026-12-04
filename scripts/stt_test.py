"""Measure STT accuracy and speed on local clips in samples/.

For every audio file in samples/, transcribe twice per provider:
  1. language auto-detect
  2. language hint taken from the filename prefix (en_, hi_, kn_)

Prints one table per provider with: detected language, audio duration, elapsed
time, real-time factor (elapsed / duration) and the full transcript.

Examples:
    WHISPER_MODEL=tiny uv run python scripts/stt_test.py
    PYTHONPATH=. uv run python scripts/stt_test.py --providers whisper,sarvam
"""

from __future__ import annotations

import argparse
import os
from pathlib import Path

from backend.app.stt import build_provider

SAMPLES_DIR = Path(__file__).resolve().parent.parent / "samples"
AUDIO_EXTS = {".wav", ".mp3", ".m4a", ".ogg", ".flac", ".webm", ".opus"}
KNOWN_HINTS = {"en", "hi", "kn"}


def hint_from_name(path: Path) -> str | None:
    """Return the language hint from a filename prefix like 'en_clip.wav'."""
    prefix = path.stem.split("_", 1)[0].lower()
    return prefix if prefix in KNOWN_HINTS else None


def run_one(provider, path: Path, language: str | None):
    res = provider.transcribe(str(path), language)
    rtf = res.elapsed_s / res.duration_s if res.duration_s else float("nan")
    return res, rtf


def print_table(name: str, provider, files: list[Path]) -> None:
    models = {
        "whisper": os.getenv("WHISPER_MODEL", "small"),
        "sarvam": "saaras:v3",
        "indic": "indic-conformer-600m",
        "auto": "whisper+indic (per-language)",
    }
    model = models.get(name, name)
    print(f"\n=== Provider: {name}  (model: {model}) ===\n")

    header = (
        f"{'filename':<22} {'hint':<5} {'detected':<9} "
        f"{'dur_s':>7} {'elapsed_s':>10} {'rtf':>6}  transcript"
    )
    print(header)
    print("-" * len(header))

    for path in files:
        hint = hint_from_name(path)
        # Pass 1: auto-detect. Pass 2: with the filename hint, when one exists.
        modes = [None] if hint is None else [None, hint]
        for mode_hint in modes:
            try:
                res, rtf = run_one(provider, path, mode_hint)
                print(
                    f"{path.name:<22} {str(mode_hint or 'auto'):<5} "
                    f"{res.language:<9} {res.duration_s:>7.2f} "
                    f"{res.elapsed_s:>10.2f} {rtf:>6.2f}  {res.text}"
                )
            except Exception as exc:  # noqa: BLE001 - show, don't abort the table
                print(
                    f"{path.name:<22} {str(mode_hint or 'auto'):<5} "
                    f"{'ERROR':<9} {'':>7} {'':>10} {'':>6}  {exc}"
                )
        print()


def main() -> None:
    parser = argparse.ArgumentParser(description="Compare STT providers on samples/.")
    choices = ["whisper", "sarvam", "indic", "auto"]
    parser.add_argument(
        "--providers",
        default="whisper",
        help=f"Comma-separated list from {choices} (default: whisper).",
    )
    args = parser.parse_args()
    provider_names = [p.strip() for p in args.providers.split(",") if p.strip()]
    bad = [n for n in provider_names if n not in choices]
    if bad:
        parser.error(f"invalid provider(s) {bad}; choose from {choices}")

    files = sorted(
        p for p in SAMPLES_DIR.glob("*") if p.suffix.lower() in AUDIO_EXTS
    )
    if not files:
        print(f"No audio files found in {SAMPLES_DIR}. Nothing to do.")
        return

    for name in provider_names:
        # Only the explicit Sarvam provider needs the API key (auto no longer
        # routes to Sarvam).
        if name == "sarvam" and not os.getenv("SARVAM_API_KEY"):
            print(f"\n=== Provider: {name} ===")
            print("SARVAM_API_KEY is not set; skipping this provider.\n")
            continue
        try:
            provider = build_provider(name)
        except ValueError as exc:
            print(f"\n=== Provider: {name} ===\n{exc}\n")
            continue
        print_table(name, provider, files)


if __name__ == "__main__":
    main()
