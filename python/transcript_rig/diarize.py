#!/usr/bin/env python3
"""Local pyannote diarization helper.

No cloud inference is performed. Model download/hydration uses Hugging Face only when
HF_TOKEN/HUGGING_FACE_HUB_TOKEN is provided and the gated model has been accepted.
"""
from __future__ import annotations

import argparse
import json
import os
from pathlib import Path


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("audio")
    parser.add_argument("--output", required=True)
    parser.add_argument("--min-speakers", type=int, default=None)
    parser.add_argument("--max-speakers", type=int, default=None)
    args = parser.parse_args()

    token = os.environ.get("HF_TOKEN") or os.environ.get("HUGGING_FACE_HUB_TOKEN")
    if not token:
        raise SystemExit("HF_TOKEN or HUGGING_FACE_HUB_TOKEN is required for pyannote gated model hydration")

    # A handful of pyannote ops lack MPS kernels; fall back per-op instead of
    # aborting the run. Must be set before torch initializes its MPS backend.
    os.environ.setdefault("PYTORCH_ENABLE_MPS_FALLBACK", "1")

    import soundfile as sf
    import torch
    from pyannote.audio import Pipeline

    # pyannote 4 delegates path decoding to torchcodec, whose macOS wheels can
    # lag Homebrew FFmpeg. Preloading WAV/FLAC with soundfile avoids that fragile
    # runtime link while keeping inference fully local.
    samples, sample_rate = sf.read(args.audio, dtype="float32", always_2d=True)
    waveform = torch.from_numpy(samples.T.copy())
    audio = {"waveform": waveform, "sample_rate": sample_rate}

    pipeline = Pipeline.from_pretrained("pyannote/speaker-diarization-community-1", token=token)

    # CPU diarization of a 100-minute meeting takes ~3h wall; MPS is typically
    # 5-10x faster on Apple Silicon. TRANSCRIPT_RIG_DIARIZE_DEVICE=cpu opts out.
    device_name = os.environ.get("TRANSCRIPT_RIG_DIARIZE_DEVICE")
    if device_name is None and torch.backends.mps.is_available():
        device_name = "mps"
    if device_name and device_name != "cpu":
        try:
            pipeline.to(torch.device(device_name))
            print(f"diarize: using {device_name}", flush=True)
        except Exception as error:  # noqa: BLE001 - fall back to CPU on any device failure
            print(f"diarize: {device_name} unavailable ({error}); using cpu", flush=True)
    else:
        print("diarize: using cpu", flush=True)

    diarization = pipeline(audio, min_speakers=args.min_speakers, max_speakers=args.max_speakers)
    exclusive = getattr(diarization, "exclusive_speaker_diarization", None) or getattr(diarization, "exclusive", None)
    annotation = exclusive if exclusive is not None else diarization

    rows = []
    for idx, (segment, _track, speaker) in enumerate(annotation.itertracks(yield_label=True)):
        rows.append({
            "id": f"dia_{idx:06d}",
            "startMs": int(round(segment.start * 1000)),
            "endMs": int(round(segment.end * 1000)),
            "speaker": str(speaker),
        })
    Path(args.output).parent.mkdir(parents=True, exist_ok=True)
    Path(args.output).write_text("\n".join(json.dumps(row) for row in rows) + ("\n" if rows else ""))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
