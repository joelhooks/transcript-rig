#!/usr/bin/env python3
"""Optional local alignment probe.

v1 does not enable this by default because WhisperX alignment support on Apple
Silicon/macOS must be validated per machine/model. This script fails closed.
"""
from __future__ import annotations

import argparse


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("audio")
    parser.add_argument("asr_json")
    parser.add_argument("--output", required=True)
    parser.parse_args()
    try:
        import whisperx  # noqa: F401
    except Exception as exc:  # pragma: no cover - runtime helper
        raise SystemExit(f"whisperx is not available in the uv env: {exc}")
    raise SystemExit("alignment.mode=whisperx-local is scaffolded but not production-ready in v1; use explicit config and validate before claiming forced alignment")


if __name__ == "__main__":
    raise SystemExit(main())
