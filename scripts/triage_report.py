"""Eyeball the scored urgency triage against the golden set.

Runs every case in backend/tests/golden_triage.yaml through extract() and
prints a table of text, expected band, actual urgency and the urgency_reason,
so the scoring can be reviewed by hand. Does not assert anything.

Run:
    uv run python scripts/triage_report.py            # all cases
    uv run python scripts/triage_report.py hi kn      # only these languages
    uv run python scripts/triage_report.py --mismatch # only out-of-band rows
"""

from __future__ import annotations

import pathlib
import sys

import yaml

# Allow `python scripts/triage_report.py` from the repo root.
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parents[1]))

from backend.app.extraction import extract  # noqa: E402

GOLDEN = pathlib.Path(__file__).resolve().parents[1] / "backend/tests/golden_triage.yaml"
RANK = {"low": 0, "medium": 1, "high": 2}
LEVELS = ("low", "medium", "high")


def _band(case: dict) -> str:
    lo = case["min_urgency"]
    hi = case.get("max_urgency")
    return lo if hi in (None, lo) else f"{lo}..{hi}"


def _in_band(case: dict, actual: str) -> bool:
    if RANK[actual] < RANK[case["min_urgency"]]:
        return False
    hi = case.get("max_urgency")
    return not (hi is not None and RANK[actual] > RANK[hi])


def main(argv: list[str]) -> int:
    langs = {a for a in argv if not a.startswith("-")}
    mismatch_only = "--mismatch" in argv

    cases = yaml.safe_load(GOLDEN.open(encoding="utf-8"))
    if langs:
        cases = [c for c in cases if c.get("lang", "en") in langs]

    title = "TRIAGE REPORT"
    if langs:
        title += f" — langs: {', '.join(sorted(langs))}"
    print(title)
    print("=" * len(title))
    header = f"{'lang':<4}  {'expected':<13}  {'actual':<7}  {'ok':<3}  text / reason"
    print(header)
    print("-" * len(header))

    counts: dict[str, int] = {lvl: 0 for lvl in LEVELS}
    under = over = 0
    for c in cases:
        r = extract(c["text"], c.get("lang", "en"))
        actual = r["urgency"]
        counts[actual] = counts.get(actual, 0) + 1
        ok = _in_band(c, actual)
        if not ok:
            if RANK[actual] < RANK[c["min_urgency"]]:
                under += 1
            else:
                over += 1
        if mismatch_only and ok:
            continue
        mark = "OK" if ok else "!!"
        print(f"{c.get('lang', 'en'):<4}  {_band(c):<13}  {actual:<7}  {mark:<3}  {c['text']}")
        print(f"{'':<33}  -> {r['urgency_reason']}")

    print("-" * len(header))
    print(
        f"{len(cases)} cases | "
        + " ".join(f"{lvl}={counts.get(lvl, 0)}" for lvl in LEVELS)
        + f" | under-triage={under} over-triage={over}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main(sys.argv[1:]))
