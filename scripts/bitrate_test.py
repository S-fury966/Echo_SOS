"""Measure how low we can push the Opus bitrate before ASR degrades.

For each en_/hi_/kn_ clip in samples/, transcribe the ORIGINAL (reference),
then re-encode at a range of Opus bitrates and compare each transcript to the
reference with difflib similarity, plus whether the rule-based extraction
(incident_type + injured_count) still matches.

Env: same as scripts/stt_test.py (STT_PROVIDER=auto, HF_HUB_OFFLINE=1 if the
model is cached). Run:

    HF_HUB_OFFLINE=1 STT_PROVIDER=auto PYTHONPATH=. \
        uv run --extra indic python scripts/bitrate_test.py [--noise]
"""

from __future__ import annotations

import argparse
import difflib
import os
import subprocess
import tempfile
from pathlib import Path

from backend.app.extraction import extract
from backend.app.stt import get_provider

SAMPLES_DIR = Path(__file__).resolve().parent.parent / "samples"
AUDIO_EXTS = {".wav", ".mp3", ".m4a", ".ogg", ".flac", ".webm", ".opus"}
KNOWN_HINTS = {"en", "hi", "kn"}
BITRATES_KBPS = [6, 8, 12, 16, 24, 32]
SIM_THRESHOLD = 0.95


def hint_from_name(path: Path) -> str | None:
    prefix = path.stem.split("_", 1)[0].lower()
    return prefix if prefix in KNOWN_HINTS else None


def encode_opus(src: Path, bitrate_kbps: int, dst: str, noise: bool) -> None:
    """Encode src -> dst as mono 16 kHz Opus/webm at the given bitrate.

    With noise=True, mix in white noise at roughly 15 dB SNR before encoding
    (speech normalized to ~ -17 dBFS, noise at ~ -32 dBFS).
    """
    cmd = ["ffmpeg", "-y", "-nostdin", "-i", str(src)]
    if noise:
        # Add a white-noise source and mix it with the speech.
        cmd += [
            "-f", "lavfi", "-i", "anoisesrc=color=white:amplitude=0.025",
            "-filter_complex",
            "[0:a]aformat=channel_layouts=mono,volume=0.9[s];"
            "[1:a][s]amix=inputs=2:duration=shortest:weights=1 1[m]",
            "-map", "[m]",
        ]
    cmd += [
        "-ac", "1", "-ar", "16000",
        "-c:a", "libopus", "-b:a", f"{bitrate_kbps}k", "-application", "voip",
        dst,
    ]
    proc = subprocess.run(cmd, capture_output=True)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.decode("utf-8", "replace")[-500:])


def similarity(a: str, b: str) -> float:
    return difflib.SequenceMatcher(None, a, b).ratio()


def extraction_matches(ref_text: str, cand_text: str, lang: str) -> bool:
    r = extract(ref_text, lang)
    c = extract(cand_text, lang)
    return (
        r["incident_type"] == c["incident_type"]
        and r["injured_count"] == c["injured_count"]
    )


def transcribe(provider, path: str, lang: str) -> str:
    return provider.transcribe(path, lang).text.strip()


def run_clip(provider, clip: Path, lang: str, noise: bool, tmpdir: str) -> list[dict]:
    """Return a list of result rows for one clip (original + each bitrate)."""
    ref_text = transcribe(provider, str(clip), lang)
    ref_size = clip.stat().st_size

    rows = [{
        "bitrate": "original", "size": ref_size, "pct": 100.0,
        "sim": 1.0, "match": True, "text": ref_text,
    }]

    for br in BITRATES_KBPS:
        dst = os.path.join(tmpdir, f"{clip.stem}_{br}k.webm")
        try:
            encode_opus(clip, br, dst, noise)
            size = os.path.getsize(dst)
            text = transcribe(provider, dst, lang)
            rows.append({
                "bitrate": f"{br}k", "size": size,
                "pct": 100.0 * size / ref_size if ref_size else float("nan"),
                "sim": similarity(ref_text, text),
                "match": extraction_matches(ref_text, text, lang),
                "text": text,
            })
        except Exception as exc:  # noqa: BLE001 - show, don't abort the table
            rows.append({
                "bitrate": f"{br}k", "size": 0, "pct": 0.0,
                "sim": 0.0, "match": False, "text": f"<error: {exc}>",
            })
        finally:
            try:
                os.remove(dst)
            except OSError:
                pass
    return rows


def print_table(clip: Path, lang: str, rows: list[dict]) -> None:
    print(f"\n=== {clip.name}  (lang={lang}) ===\n")
    header = (
        f"{'bitrate':<9} {'size_B':>8} {'%orig':>7} {'sim':>6} "
        f"{'extract':>8}  transcript"
    )
    print(header)
    print("-" * len(header))
    for r in rows:
        match = "—" if r["bitrate"] == "original" else ("yes" if r["match"] else "NO")
        print(
            f"{r['bitrate']:<9} {r['size']:>8} {r['pct']:>6.1f}% "
            f"{r['sim']:>6.2f} {match:>8}  {r['text']}"
        )


def recommend(all_results: dict[str, list[dict]]) -> str:
    """Lowest bitrate where every clip has sim >= threshold AND extract matches."""
    for br in BITRATES_KBPS:
        label = f"{br}k"
        ok = True
        for rows in all_results.values():
            row = next((r for r in rows if r["bitrate"] == label), None)
            if row is None or row["sim"] < SIM_THRESHOLD or not row["match"]:
                ok = False
                break
        if ok:
            return (
                f"RECOMMENDED bitrate: {br} kbps "
                f"(lowest where all clips have similarity >= {SIM_THRESHOLD:.2f} "
                f"and extraction matches)."
            )
    return (
        f"RECOMMENDED bitrate: none of {BITRATES_KBPS} kbps met "
        f"similarity >= {SIM_THRESHOLD:.2f} AND extraction match for all clips; "
        f"use the highest tested (32 kbps) or record higher."
    )


def main() -> None:
    parser = argparse.ArgumentParser(description="Opus bitrate sweep vs ASR quality.")
    parser.add_argument(
        "--noise", action="store_true",
        help="Also mix white noise at ~15 dB SNR before encoding.",
    )
    args = parser.parse_args()

    clips = sorted(
        p for p in SAMPLES_DIR.glob("*")
        if p.suffix.lower() in AUDIO_EXTS and hint_from_name(p)
    )
    if not clips:
        print(f"No en_/hi_/kn_ clips found in {SAMPLES_DIR}.")
        return

    provider = get_provider()

    for noise in ([False, True] if args.noise else [False]):
        banner = "WITH ~15 dB SNR WHITE NOISE" if noise else "CLEAN AUDIO"
        print(f"\n################ {banner} ################")
        all_results: dict[str, list[dict]] = {}
        with tempfile.TemporaryDirectory() as tmpdir:
            for clip in clips:
                lang = hint_from_name(clip) or "en"
                rows = run_clip(provider, clip, lang, noise, tmpdir)
                all_results[clip.name] = rows
                print_table(clip, lang, rows)
        print()
        print(recommend(all_results))


if __name__ == "__main__":
    main()
