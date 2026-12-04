"""Golden regression test for the scored urgency triage.

Every case in golden_triage.yaml is run through extract(); the triage must be
at least `min_urgency` (UNDER-triage is a hard failure) and at most
`max_urgency` when that bound is given (OVER-triage fails too, but is reported
separately so it can be eyeballed).

Run just this file with output:
    uv run pytest backend/tests/test_golden_triage.py -q -s
"""

from __future__ import annotations

import pathlib
from collections import Counter

import pytest
import yaml

from backend.app.extraction import extract

_GOLDEN = pathlib.Path(__file__).parent / "golden_triage.yaml"

# low < medium < high
_RANK = {"low": 0, "medium": 1, "high": 2}
_LEVELS = ("low", "medium", "high")


def _load_cases() -> list[dict]:
    with _GOLDEN.open(encoding="utf-8") as fh:
        cases = yaml.safe_load(fh)
    assert isinstance(cases, list) and cases, "golden_triage.yaml is empty"
    for i, c in enumerate(cases):
        assert "text" in c, f"case {i} missing 'text'"
        assert c.get("min_urgency") in _RANK, f"case {i} bad min_urgency"
        if c.get("max_urgency") is not None:
            assert c["max_urgency"] in _RANK, f"case {i} bad max_urgency"
            assert _RANK[c["max_urgency"]] >= _RANK[c["min_urgency"]], (
                f"case {i}: max_urgency < min_urgency"
            )
    return cases


CASES = _load_cases()


def _case_id(c: dict) -> str:
    return f"{c.get('lang', 'en')}:{c['text'][:40]}"


def test_golden_set_is_large_and_multilingual():
    assert len(CASES) >= 100, f"need >= 100 golden cases, have {len(CASES)}"
    langs = {c.get("lang", "en") for c in CASES}
    assert {"en", "hi", "kn"} <= langs, f"missing a language: {langs}"


@pytest.mark.parametrize("case", CASES, ids=[_case_id(c) for c in CASES])
def test_triage_within_bounds(case: dict):
    result = extract(case["text"], case.get("lang", "en"))
    actual = result["urgency"]
    reason = result["urgency_reason"]
    lo = case["min_urgency"]
    hi = case.get("max_urgency")

    # UNDER-triage: hard failure — never route a real emergency too low.
    assert _RANK[actual] >= _RANK[lo], (
        f"UNDER-TRIAGE: got {actual!r} (< {lo!r}) for {case['text']!r}\n"
        f"  reason: {reason}\n  note: {case.get('note', '')}"
    )
    # OVER-triage: also a failure, but distinct (wastes responders).
    if hi is not None:
        assert _RANK[actual] <= _RANK[hi], (
            f"OVER-TRIAGE: got {actual!r} (> {hi!r}) for {case['text']!r}\n"
            f"  reason: {reason}\n  note: {case.get('note', '')}"
        )


def test_golden_summary(capsys):
    """Not a bound check — prints counts per level and any over-triage."""
    counts: Counter = Counter()
    over: list[tuple[str, str, str]] = []
    under: list[tuple[str, str, str]] = []
    for c in CASES:
        actual = extract(c["text"], c.get("lang", "en"))["urgency"]
        counts[actual] += 1
        if _RANK[actual] < _RANK[c["min_urgency"]]:
            under.append((c["text"], c["min_urgency"], actual))
        hi = c.get("max_urgency")
        if hi is not None and _RANK[actual] > _RANK[hi]:
            over.append((c["text"], hi, actual))

    lines = [
        "",
        f"Golden triage summary ({len(CASES)} cases):",
        *(f"  {lvl:<6}: {counts.get(lvl, 0)}" for lvl in _LEVELS),
        f"  under-triage: {len(under)}   over-triage: {len(over)}",
    ]
    if over:
        lines.append("  OVER-TRIAGE cases:")
        lines += [f"    [{a} > max {m}] {t}" for t, m, a in over]
    with capsys.disabled():
        print("\n".join(lines))

    # The summary itself only hard-fails on under-triage (the dangerous case).
    assert not under, f"{len(under)} under-triaged case(s): {under}"
