"""Shared test setup."""

import os

# Never let the STT model warm-up (and its download) run during tests.
os.environ.setdefault("STT_WARMUP", "0")
