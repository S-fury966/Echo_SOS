"""Benchmark: raw-upload baseline vs the EchoSOS tiered flow on slow links.

What this does, for each en_/hi_/kn_ clip in samples/:
  * measures REAL file sizes (raw recording + Opus/webm re-encodes at 16 & 12
    kbps), REAL speech-to-text times (median of 3 runs after a warm-up, via the
    same get_provider() the server uses), REAL rule-based extraction time
    (median of 100 runs) and the REAL Tier 0 alert payload size;
  * feeds those measured numbers through a SIMPLE, MODELED network link
    (configurable profiles at the top of this file) to estimate, from the
    moment the user taps, how soon the control room gets a first signal, the
    transcribed text, and the full extracted details, under each flow.

Everything that is measured vs. modeled is stated in the output and in
docs/BENCHMARK.md. Real-network numbers from a phone (the Speak page Debug
panel) will differ from the modeled link here.

Run (full, needs the cached STT model):

    HF_HUB_OFFLINE=1 STT_PROVIDER=auto PYTHONPATH=. \\
        uv run --extra indic python scripts/benchmark.py

Quick re-run reusing cached STT timings from docs/benchmark.json:

    PYTHONPATH=. uv run python scripts/benchmark.py --no-stt
"""

from __future__ import annotations

import argparse
import difflib
import json
import os
import statistics
import subprocess
import sys
import tempfile
import time
from datetime import datetime, timezone
from pathlib import Path

# Make `backend` importable even without PYTHONPATH=.
ROOT = Path(__file__).resolve().parent.parent
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.app.extraction import extract  # noqa: E402
from backend.app.models import AlertIn  # noqa: E402

SAMPLES_DIR = ROOT / "samples"
DOCS_DIR = ROOT / "docs"
JSON_PATH = DOCS_DIR / "benchmark.json"
MD_PATH = DOCS_DIR / "BENCHMARK.md"

KNOWN_HINTS = {"en", "hi", "kn"}
AUDIO_EXTS = {".wav", ".mp3", ".m4a", ".ogg", ".flac", ".webm", ".opus"}

# --------------------------------------------------------------------------
# MODELED assumptions (edit these freely).
# --------------------------------------------------------------------------

# Opus bitrates we encode and compare (kbps).
OPUS_BITRATES_KBPS = [16, 12]
PRIMARY_BITRATE_KBPS = 16  # the bitrate the phone sends by default

# Assumed HTTP overhead added to every request/response on the wire (bytes).
# MODELED: request line + headers (method, path, host, content-type, etc.).
HTTP_HEADER_BYTES = 300

# MODELED connection setup cost: the FIRST request on a new connection pays this
# many extra round trips before any data flows (default 2 = TCP + TLS). Override
# at runtime with --handshake-rtts (0 recovers the old single-RTT numbers).
HANDSHAKE_RTTS = 2

# STT timing: one warm-up run (discarded) then this many timed runs; median.
STT_WARMUP_RUNS = 1
STT_TIMED_RUNS = 3
# Extraction timing: median over this many runs.
EXTRACT_RUNS = 100

# MODELED network link profiles: uplink throughput + round-trip time.
# label -> (uplink_kbps, rtt_ms)
LINK_PROFILES: dict[str, dict[str, float]] = {
    "2G-like": {"uplink_kbps": 50, "rtt_ms": 800},
    "Slow 3G": {"uplink_kbps": 400, "rtt_ms": 400},
    "4G": {"uplink_kbps": 5000, "rtt_ms": 60},
}

# MODELED transfer-time formula. A first request on a new connection also pays
# HANDSHAKE_RTTS * RTT of connection setup before any data flows.
#     transfer_s = [handshake_rtts * RTT, first request only]
#                  + RTT + (n_bytes * 8) / uplink_bps
TRANSFER_FORMULA = (
    "transfer_s = (handshake_rtts * RTT  [first request only]) "
    "+ RTT + (bytes * 8) / uplink_bps"
)


# --------------------------------------------------------------------------
# Helpers
# --------------------------------------------------------------------------

def hint_from_name(path: Path) -> str | None:
    prefix = path.stem.split("_", 1)[0].lower()
    return prefix if prefix in KNOWN_HINTS else None


def transfer_s(
    n_bytes: float, uplink_kbps: float, rtt_ms: float, first_request: bool = False
) -> float:
    """MODELED transfer time for n_bytes over a link (see TRANSFER_FORMULA).

    A first request on a new connection also pays HANDSHAKE_RTTS * RTT of
    connection setup before any data flows.
    """
    rtt_s = rtt_ms / 1000.0
    handshake_s = (HANDSHAKE_RTTS * rtt_s) if first_request else 0.0
    return handshake_s + rtt_s + (n_bytes * 8.0) / (uplink_kbps * 1000.0)


def ffprobe_duration_s(path: Path) -> float:
    """MEASURED clip duration via ffprobe (seconds)."""
    out = subprocess.run(
        [
            "ffprobe", "-v", "error",
            "-show_entries", "format=duration",
            "-of", "default=noprint_wrappers=1:nokey=1",
            str(path),
        ],
        capture_output=True, text=True,
    )
    try:
        return float(out.stdout.strip())
    except ValueError:
        return float("nan")


def encode_opus(src: Path, bitrate_kbps: int, dst: str) -> None:
    """Encode src -> dst as mono 16 kHz Opus/webm (voip) at the given bitrate."""
    cmd = [
        "ffmpeg", "-y", "-nostdin", "-i", str(src),
        "-ac", "1", "-ar", "16000",
        "-c:a", "libopus", "-b:a", f"{bitrate_kbps}k", "-application", "voip",
        dst,
    ]
    proc = subprocess.run(cmd, capture_output=True)
    if proc.returncode != 0:
        raise RuntimeError(proc.stderr.decode("utf-8", "replace")[-500:])


def similarity(a: str, b: str) -> float:
    return difflib.SequenceMatcher(None, a, b).ratio()


def timed_stt(provider, path: str, lang: str) -> tuple[float, str]:
    """Return (median elapsed seconds, transcript) over warm-up + timed runs."""
    # Warm-up (discarded).
    for _ in range(STT_WARMUP_RUNS):
        provider.transcribe(path, lang)
    times: list[float] = []
    text = ""
    for _ in range(STT_TIMED_RUNS):
        start = time.perf_counter()
        res = provider.transcribe(path, lang)
        times.append(time.perf_counter() - start)
        text = res.text.strip()
    return statistics.median(times), text


def timed_extract(text: str, lang: str) -> float:
    """Return median extract() time (seconds) over EXTRACT_RUNS runs."""
    times: list[float] = []
    for _ in range(EXTRACT_RUNS):
        start = time.perf_counter()
        extract(text, lang)
        times.append(time.perf_counter() - start)
    return statistics.median(times)


def alert_payload_bytes(clip_stem: str) -> int:
    """REAL Tier 0 alert JSON body size in bytes (headers added separately)."""
    alert = AlertIn(
        incident_id=f"bench-{clip_stem}",
        lat=12.9716,
        lon=77.5946,
        device_id="bench-device-0001",
        created_at=1_700_000_000.0,
        seq=0,
    )
    body = alert.model_dump_json()
    return len(body.encode("utf-8"))


# --------------------------------------------------------------------------
# Measurement (REAL values)
# --------------------------------------------------------------------------

def measure_clips(clips: list[Path], use_stt: bool, cache: dict | None) -> list[dict]:
    """Measure every clip; returns a list of per-clip measurement dicts."""
    provider = None
    if use_stt:
        from backend.app.stt import get_provider
        provider = get_provider()

    cached_by_clip: dict[str, dict] = {}
    if not use_stt:
        for m in (cache or {}).get("measurements", []):
            cached_by_clip[m["clip"]] = m

    measurements: list[dict] = []
    with tempfile.TemporaryDirectory() as tmpdir:
        for clip in clips:
            lang = hint_from_name(clip) or "en"
            print(f"  measuring {clip.name} (lang={lang}) ...", flush=True)

            duration_s = ffprobe_duration_s(clip)
            raw_size = clip.stat().st_size

            # Encode the two Opus variants and measure their sizes.
            enc_paths: dict[int, str] = {}
            enc_sizes: dict[int, int] = {}
            for br in OPUS_BITRATES_KBPS:
                dst = os.path.join(tmpdir, f"{clip.stem}_{br}k.webm")
                encode_opus(clip, br, dst)
                enc_paths[br] = dst
                enc_sizes[br] = os.path.getsize(dst)

            if use_stt:
                stt_raw_s, text_raw = timed_stt(provider, str(clip), lang)
                stt_enc_s: dict[int, float] = {}
                sim_enc: dict[int, float] = {}
                text_enc: dict[int, str] = {}
                for br in OPUS_BITRATES_KBPS:
                    t, txt = timed_stt(provider, enc_paths[br], lang)
                    stt_enc_s[br] = t
                    text_enc[br] = txt
                    sim_enc[br] = similarity(text_raw, txt)
            else:
                prev = cached_by_clip.get(clip.name)
                if prev is None:
                    raise SystemExit(
                        f"--no-stt: no cached STT timing for {clip.name} in "
                        f"{JSON_PATH}. Run once without --no-stt first."
                    )
                stt_raw_s = prev["stt_raw_s"]
                text_raw = prev.get("transcripts", {}).get("raw", "")
                stt_enc_s = {br: prev["stt_opus_s"][str(br)] for br in OPUS_BITRATES_KBPS}
                sim_enc = {br: prev["sim_opus"][str(br)] for br in OPUS_BITRATES_KBPS}
                text_enc = {
                    br: prev.get("transcripts", {}).get(f"opus{br}", "")
                    for br in OPUS_BITRATES_KBPS
                }

            extract_s = timed_extract(text_raw or "accident", lang)
            alert_json = alert_payload_bytes(clip.stem)

            measurements.append({
                "clip": clip.name,
                "language": lang,
                "duration_s": duration_s,
                "raw_size_bytes": raw_size,
                "opus_bytes": {str(br): enc_sizes[br] for br in OPUS_BITRATES_KBPS},
                "alert_json_bytes": alert_json,
                "alert_total_bytes": alert_json + HTTP_HEADER_BYTES,
                "stt_raw_s": stt_raw_s,
                "stt_opus_s": {str(br): stt_enc_s[br] for br in OPUS_BITRATES_KBPS},
                "extract_s": extract_s,
                "sim_opus": {str(br): sim_enc[br] for br in OPUS_BITRATES_KBPS},
                "transcripts": {
                    "raw": text_raw,
                    **{f"opus{br}": text_enc[br] for br in OPUS_BITRATES_KBPS},
                },
            })
    return measurements


# --------------------------------------------------------------------------
# Scenario computation (MODELED link applied to REAL measurements)
# --------------------------------------------------------------------------

def compute_scenarios(m: dict, profile: dict[str, float]) -> list[dict]:
    """Return scenario rows for one clip under one link profile."""
    up = profile["uplink_kbps"]
    rtt = profile["rtt_ms"]
    S = m["duration_s"]
    headers = HTTP_HEADER_BYTES

    rows: list[dict] = []

    # --- Baseline: speak S, upload RAW (new connection), then STT, extract ---
    base_bytes = m["raw_size_bytes"] + headers
    base_total = (
        S
        + transfer_s(base_bytes, up, rtt, first_request=True)
        + m["stt_raw_s"]
        + m["extract_s"]
    )
    rows.append({
        "scenario": "Baseline (raw upload)",
        "first_signal_s": base_total,
        "text_s": base_total,
        "full_details_s": base_total,
        "bytes_sent": base_bytes,
        "saved_pct": 0.0,
    })

    # --- Baseline + Opus (no Tier 0): speak S, upload 16 kbps Opus, STT,
    #     extract. Isolates the compression gain from the early-alert gain. ---
    opus_only_bytes = m["opus_bytes"][str(PRIMARY_BITRATE_KBPS)] + headers
    opus_only_total = (
        S
        + transfer_s(opus_only_bytes, up, rtt, first_request=True)
        + m["stt_opus_s"][str(PRIMARY_BITRATE_KBPS)]
        + m["extract_s"]
    )
    rows.append({
        "scenario": f"Baseline + Opus (no Tier 0, {PRIMARY_BITRATE_KBPS} kbps)",
        "first_signal_s": opus_only_total,
        "text_s": opus_only_total,
        "full_details_s": opus_only_total,
        "bytes_sent": opus_only_bytes,
        "saved_pct": (
            100.0 * (base_bytes - opus_only_bytes) / base_bytes if base_bytes else 0.0
        ),
    })

    # --- EchoSOS: Tier 0 alert at tap (new connection), then compressed voice
    #     (reuses the connection, so no handshake on the voice upload). ---
    alert_bytes = m["alert_total_bytes"]
    first_signal = transfer_s(alert_bytes, up, rtt, first_request=True)
    for br in OPUS_BITRATES_KBPS:
        voice_bytes = m["opus_bytes"][str(br)] + headers
        text_s = S + transfer_s(voice_bytes, up, rtt) + m["stt_opus_s"][str(br)]
        full_s = text_s + m["extract_s"]
        total_bytes = alert_bytes + voice_bytes
        saved = 100.0 * (base_bytes - total_bytes) / base_bytes if base_bytes else 0.0
        rows.append({
            "scenario": f"EchoSOS (tiered, {br} kbps)",
            "first_signal_s": first_signal,
            "text_s": text_s,
            "full_details_s": full_s,
            "bytes_sent": total_bytes,
            "saved_pct": saved,
        })
    return rows


def build_results(measurements: list[dict]) -> dict:
    """Scenario results grouped by link profile -> language -> rows."""
    results: dict[str, list[dict]] = {}
    for label, profile in LINK_PROFILES.items():
        profile_rows: list[dict] = []
        for m in measurements:
            for row in compute_scenarios(m, profile):
                profile_rows.append({"language": m["language"], **row})
        results[label] = profile_rows
    return results


# --------------------------------------------------------------------------
# Rendering
# --------------------------------------------------------------------------

def _fmt_bytes(n: int) -> str:
    return f"{n:,}"


def render_table_console(label: str, profile: dict[str, float], rows: list[dict]) -> str:
    out: list[str] = []
    out.append(
        f"\n### Link profile: {label}  "
        f"(MODELED: {profile['uplink_kbps']:.0f} kbps up, "
        f"{profile['rtt_ms']:.0f} ms RTT)\n"
    )
    header = (
        f"{'lang':<5} {'scenario':<38} {'first sig':>9} {'text':>8} "
        f"{'full':>8} {'bytes':>9} {'saved%':>7}"
    )
    out.append(header)
    out.append("-" * len(header))
    for r in rows:
        out.append(
            f"{r['language']:<5} {r['scenario']:<38} "
            f"{r['first_signal_s']:>8.2f}s {r['text_s']:>7.2f}s "
            f"{r['full_details_s']:>7.2f}s {_fmt_bytes(r['bytes_sent']):>9} "
            f"{r['saved_pct']:>6.1f}%"
        )
    return "\n".join(out)


def render_table_md(label: str, profile: dict[str, float], rows: list[dict]) -> str:
    out: list[str] = []
    out.append(
        f"### Link profile: {label} "
        f"_(MODELED: {profile['uplink_kbps']:.0f} kbps up, "
        f"{profile['rtt_ms']:.0f} ms RTT)_\n"
    )
    out.append(
        "| Language | Scenario | First signal (s) | Text (s) | "
        "Full details (s) | Bytes sent | Bytes saved % |"
    )
    out.append("|---|---|--:|--:|--:|--:|--:|")
    for r in rows:
        out.append(
            f"| {r['language']} | {r['scenario']} | "
            f"{r['first_signal_s']:.2f} | {r['text_s']:.2f} | "
            f"{r['full_details_s']:.2f} | {_fmt_bytes(r['bytes_sent'])} | "
            f"{r['saved_pct']:.1f}% |"
        )
    return "\n".join(out)


def render_method_section(measurements: list[dict]) -> str:
    lines: list[str] = []
    lines.append("## Method and assumptions\n")
    lines.append(
        "This benchmark combines **real measured values** with a **simple "
        "modeled network link**. It is an estimate, not a field measurement.\n"
    )
    lines.append("**Measured (real) on this machine:**\n")
    lines.append(
        "- Original recording size, and Opus/webm re-encode sizes "
        "(mono, 16 kHz, `-application voip`) at "
        f"{', '.join(f'{br} kbps' for br in OPUS_BITRATES_KBPS)} — via `ffmpeg`."
    )
    lines.append(
        f"- Speech-to-text time via the server's `get_provider()` "
        f"(`STT_PROVIDER=auto`, language from the filename prefix): median of "
        f"{STT_TIMED_RUNS} runs after {STT_WARMUP_RUNS} warm-up run, per clip "
        f"and per encoded version."
    )
    lines.append(
        "- Transcript similarity of each encoded version to the original-clip "
        "transcript (`difflib` ratio)."
    )
    lines.append(
        f"- Rule-based `extract()` time: median of {EXTRACT_RUNS} runs."
    )
    lines.append(
        "- Tier 0 alert payload: the real JSON body of an `AlertIn` "
        "(incident_id, lat, lon, device_id, created_at, seq), byte-counted."
    )
    lines.append("- Clip speech duration S via `ffprobe`.\n")
    lines.append("**Modeled (assumed):**\n")
    lines.append(
        f"- HTTP overhead: **{HTTP_HEADER_BYTES} bytes** added to every "
        "request/response on the wire (request line + headers). _Assumption._"
    )
    lines.append(
        f"- Connection setup: the first request on a new connection pays "
        f"**{HANDSHAKE_RTTS} extra RTT** (`--handshake-rtts`, default 2 = "
        f"TCP + TLS) before any data flows. In EchoSOS this is the Tier 0 "
        f"alert; in the baselines it is the upload. `--handshake-rtts 0` "
        f"recovers the old single-RTT numbers. _Assumption._"
    )
    lines.append("- Network link profiles (uplink throughput + round-trip time):")
    for label, p in LINK_PROFILES.items():
        lines.append(
            f"  - **{label}**: {p['uplink_kbps']:.0f} kbps up, "
            f"{p['rtt_ms']:.0f} ms RTT."
        )
    lines.append(
        f"- Transfer time for N bytes (round trip + serialization, plus the "
        f"handshake on a first request): `{TRANSFER_FORMULA}`, with RTT in "
        f"seconds, uplink in bits/s, and `handshake_rtts = {HANDSHAKE_RTTS}`."
    )
    lines.append("")
    lines.append("**Scenarios (timed from the moment the user taps):**\n")
    lines.append(
        "- **Baseline (raw upload):** speak for S, upload the raw recording, "
        "run STT, run extraction. First signal = text = full details = the end "
        "of all of it."
    )
    lines.append(
        f"- **Baseline + Opus (no Tier 0):** speak for S, upload the "
        f"{PRIMARY_BITRATE_KBPS} kbps Opus clip, run STT, run extraction (first "
        "signal = full details = the end). Same flow as the raw baseline but "
        "compressed, so it isolates how much of the gain is compression alone "
        "versus the early Tier 0 alert."
    )
    lines.append(
        "- **EchoSOS (tiered):** a Tier 0 alert is sent at tap, so *first "
        "signal* = transfer time of the alert bytes. The compressed voice clip "
        "uploads after S, so *text* = S + transfer(compressed) + STT, and *full "
        "details* = text + extraction. The 12 kbps variant is shown alongside "
        "the default 16 kbps."
    )
    lines.append(
        "- *Bytes sent* counts every byte over the link, including the "
        f"{HTTP_HEADER_BYTES}-byte header assumption per request (EchoSOS makes "
        "two requests: alert + voice). *Bytes saved %* is relative to the "
        "baseline raw upload.\n"
    )
    # Per-clip measured facts.
    lines.append("**Measured per-clip values used above:**\n")
    lines.append(
        "| Clip | Lang | S (s) | Raw bytes | "
        + " | ".join(f"{br} kbps bytes" for br in OPUS_BITRATES_KBPS)
        + " | Alert bytes | STT raw (s) | "
        + " | ".join(f"sim {br}k" for br in OPUS_BITRATES_KBPS)
        + " | extract (ms) |"
    )
    lines.append(
        "|---|---|--:|--:|"
        + "".join("--:|" for _ in OPUS_BITRATES_KBPS)
        + "--:|--:|"
        + "".join("--:|" for _ in OPUS_BITRATES_KBPS)
        + "--:|"
    )
    for m in measurements:
        row = (
            f"| {m['clip']} | {m['language']} | {m['duration_s']:.2f} | "
            f"{_fmt_bytes(m['raw_size_bytes'])} | "
            + " | ".join(
                _fmt_bytes(m["opus_bytes"][str(br)]) for br in OPUS_BITRATES_KBPS
            )
            + f" | {_fmt_bytes(m['alert_total_bytes'])} | {m['stt_raw_s']:.2f} | "
            + " | ".join(
                f"{m['sim_opus'][str(br)]:.2f}" for br in OPUS_BITRATES_KBPS
            )
            + f" | {m['extract_s'] * 1000:.3f} |"
        )
        lines.append(row)
    lines.append(
        f"\n_Alert bytes include the {HTTP_HEADER_BYTES}-byte header assumption._"
    )
    return "\n".join(lines)


def build_markdown(measurements: list[dict], results: dict) -> str:
    parts: list[str] = []
    parts.append("# EchoSOS benchmark — raw upload vs tiered flow\n")
    parts.append(
        "_Generated by `scripts/benchmark.py`. Real measured sizes/times over a "
        "modeled network link. **Real-network results from a phone (the Speak "
        "page Debug panel) may differ.**_\n"
    )
    parts.append(
        "## How to read this\n\n"
        "Compare the three scenarios per language. The **byte savings** come "
        "almost entirely from **compression** (raw vs Opus) — you can see this "
        "in the \"Baseline + Opus\" row, which sends the same few KB as EchoSOS. "
        "The **first-signal gain** comes from the **Tier 0 alert**: only EchoSOS "
        "puts something at the control room within a round trip of the tap, "
        "while both baselines must wait for the whole speak → upload → STT → "
        "extract chain. On **fast links** the *text* and *full details* times "
        "are similar across the compressed scenarios, because transfer is cheap "
        "and STT dominates — there the Tier 0 alert is what still sets EchoSOS "
        "apart.\n"
    )
    for label, profile in LINK_PROFILES.items():
        parts.append(render_table_md(label, profile, results[label]))
        parts.append("")
    parts.append(render_method_section(measurements))
    return "\n".join(parts) + "\n"


# --------------------------------------------------------------------------
# Main
# --------------------------------------------------------------------------

def main() -> None:
    global HANDSHAKE_RTTS
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument(
        "--no-stt", action="store_true",
        help="Reuse cached STT timings from docs/benchmark.json (quick re-run).",
    )
    parser.add_argument(
        "--handshake-rtts", type=int, default=HANDSHAKE_RTTS,
        help=(
            "Extra RTTs of connection setup on the first request of each "
            "scenario (default 2 = TCP + TLS; 0 = old single-RTT numbers)."
        ),
    )
    args = parser.parse_args()
    HANDSHAKE_RTTS = args.handshake_rtts

    clips = sorted(
        p for p in SAMPLES_DIR.glob("*")
        if p.suffix.lower() in AUDIO_EXTS and hint_from_name(p)
    )
    if not clips:
        print(f"No en_/hi_/kn_ clips found in {SAMPLES_DIR}.")
        return

    cache = None
    if args.no_stt:
        if not JSON_PATH.exists():
            raise SystemExit(
                f"--no-stt needs a previous run: {JSON_PATH} not found. "
                f"Run once without --no-stt first."
            )
        cache = json.loads(JSON_PATH.read_text())
        print(f"Reusing cached STT timings from {JSON_PATH}")

    print("Measuring clips (real sizes / STT / extraction) ...")
    try:
        measurements = measure_clips(clips, use_stt=not args.no_stt, cache=cache)
    except Exception as exc:  # noqa: BLE001
        if not args.no_stt:
            print(
                f"\nERROR while measuring (likely the STT model could not load "
                f"in this environment):\n  {exc}\n\n"
                "Run the full benchmark yourself with:\n\n"
                "  HF_HUB_OFFLINE=1 STT_PROVIDER=auto PYTHONPATH=. \\\n"
                "      uv run --extra indic python scripts/benchmark.py\n\n"
                "Once docs/benchmark.json exists you can re-run quickly with "
                "`--no-stt`."
            )
            sys.exit(1)
        raise

    results = build_results(measurements)

    # Console output.
    print("\n" + "=" * 72)
    print("EchoSOS benchmark — raw upload vs tiered flow")
    print("REAL measured sizes/times over a MODELED network link.")
    print(f"Transfer model: {TRANSFER_FORMULA}")
    print(f"HTTP header assumption: {HTTP_HEADER_BYTES} bytes/request.")
    print(f"Handshake assumption: {HANDSHAKE_RTTS} extra RTT on first request.")
    print("=" * 72)
    for label, profile in LINK_PROFILES.items():
        print(render_table_console(label, profile, results[label]))
    print()

    # Write outputs.
    DOCS_DIR.mkdir(parents=True, exist_ok=True)
    payload = {
        "generated_at": datetime.now(timezone.utc).isoformat(),
        "assumptions": {
            "http_header_bytes": HTTP_HEADER_BYTES,
            "handshake_rtts": HANDSHAKE_RTTS,
            "transfer_formula": TRANSFER_FORMULA,
            "link_profiles": LINK_PROFILES,
            "opus_bitrates_kbps": OPUS_BITRATES_KBPS,
            "stt_warmup_runs": STT_WARMUP_RUNS,
            "stt_timed_runs": STT_TIMED_RUNS,
            "extract_runs": EXTRACT_RUNS,
        },
        "measurements": measurements,
        "scenarios": results,
    }
    JSON_PATH.write_text(json.dumps(payload, indent=2, ensure_ascii=False))

    md = build_markdown(measurements, results)
    MD_PATH.write_text(md)

    print(f"Wrote {MD_PATH}")
    print(f"Wrote {JSON_PATH}")


if __name__ == "__main__":
    main()
