# transcript-rig

Standalone local transcription CLI for NAS meeting folders on Apple Silicon.

## What it does

`transcript-rig` discovers media in a local folder or `ssh://host/absolute/path`, builds a stable artifact ID from source identity + config/model digests, transcribes audio with local `mlx_whisper`, diarizes remote audio with local pyannote, writes claim-check artifacts, and optionally publishes the finished artifact back to the NAS.

No LLM rewriting. No cloud inference. No Vault/Brain/daily-note writes. On Flagg, raw media is read in place from `/Volumes/badass-media` over the direct 10GbE NFS mount; a missing mount is a typed `mount_unavailable` blocker, never permission to stage through SSH or local disk.

## Local setup

```bash
cd /Users/joel/Code/joelhooks/transcript-rig
bun install
uv sync
```

Runtime tools expected on Apple Silicon:

- Bun
- uv
- ffprobe/ffmpeg
- ssh + rsync for NAS sources
- already-installed `mlx_whisper`
- Python deps in the uv env for pyannote

`doctor` checks these without writing source data:

```bash
bun src/cli.ts doctor
```

## Gated pyannote hydration

Diarization uses `pyannote/speaker-diarization-community-1` through the local uv Python env. The helper preloads a 16 kHz mono WAV with `soundfile`, avoiding macOS TorchCodec/FFmpeg linkage drift. You must accept the gated model on Hugging Face and provide one of:

```bash
export HF_TOKEN=...
# or
export HUGGING_FACE_HUB_TOKEN=...
```

The token is read only at runtime. It is not stored by this project.

## Security / no-cloud guarantee

- ASR: local `mlx_whisper` using `mlx-community/whisper-large-v3-mlx` with word timestamps.
- Diarization: local pyannote pipeline after model hydration.
- Alignment: v1 defaults to `alignment.mode=disabled`. Native Whisper word timestamps are **not** claimed as forced alignment.
- Typesense indexing is optional and rebuildable. It only runs when `index` is requested and imports only when `TYPESENSE_URL` and `TYPESENSE_API_KEY` are present.
- Source raw files are treated immutable. SSH runs copy only selected audio into local claim-check storage, never the display video.

## Commands

```bash
bun src/cli.ts doctor
bun src/cli.ts plan <source>
bun src/cli.ts run <source> [--publish] [--index]
bun src/cli.ts resume <job-or-source> [--publish] [--index]
bun src/cli.ts status <job-or-source>
bun src/cli.ts render <artifact-root> --speaker-map speaker-map.v1.json
bun src/cli.ts index <artifact-root>
```

`plan` and `doctor` are read-only. `run` does not publish back to SSH and does not import to Typesense unless flags are explicit.

## Target NAS sample

Read-only plan:

```bash
bun src/cli.ts plan 'ssh://three-body/volume1/badass-media/joel/meetings/20236-06-23-kent-theo-joel-winning-on-youtube'
```

Full run later, when approved:

```bash
HF_TOKEN=... bun src/cli.ts run 'ssh://three-body/volume1/badass-media/joel/meetings/20236-06-23-kent-theo-joel-winning-on-youtube' --publish
```

The source path typo `20236-06-23...` is preserved in identity/path. `sourceDate` metadata is corrected to `2026-06-23`.

## Meeting shape v1

For the supplied meeting folder:

- `channel-3-microphone-0.m4a` is known speaker `Joel`.
- `channel-1-system-audio-0.m4a` is diarized into two remote speakers.
- Unknown speakers remain `REMOTE_00` / `REMOTE_01` unless a speaker map is applied.
- Display/screen video is ignored for transcription and not copied.

Speaker map example:

```json
{
  "schemaVersion": "transcript-rig.speaker-map.v1",
  "speakers": {
    "REMOTE_00": "Kent",
    "REMOTE_01": "Theo"
  }
}
```

Rerender without retranscribing:

```bash
bun src/cli.ts render .transcript-rig-work/<artifact-id> --speaker-map speaker-map.v1.json
bun src/cli.ts index .transcript-rig-work/<artifact-id>
```

## Output contract

`manifest.v1.json` also carries the Wayfinder source contract: stable source/artifact IDs, participants, hashes, visibility, authoritative path, storage/locality host, mount contract, allowed/forbidden transports, derivation chain, blockers, and supersession/tombstone lifecycle.

Canonical artifact layout:

```text
derived/transcripts/<artifact-id>/
  manifest.v1.json
  state.v1.json
  canonical/words.v1.jsonl
  canonical/turns.v1.jsonl
  raw/asr/**
  raw/diarization/**
  editorial/transcript.md
  editorial/transcript.txt
  editorial/transcript.srt
  editorial/transcript.vtt
  editorial/transcript.tsv
  analysis/chunks.v1.jsonl
  analysis/typesense-documents.v1.jsonl
  quality/report.v1.json
derived/transcripts/current.v1.json
```

For SSH sources, the project writes the artifact locally under `.transcript-rig-work/<artifact-id>` first, then publishes the artifact directory atomically via `rsync` + remote rename. The `current.v1.json` pointer is a small JSON file, not a symlink.

## Lifecycle

The XState v5 lifecycle is explicit:

```text
discovered -> staged -> transcribed -> diarized -> merged -> exported -> indexed -> complete
```

`failed` and `cancelled` are modeled terminal/restart states. Job state is persisted atomically after each stage in `state.v1.json`. Stage outputs are file claim-checks, not giant event payloads.

## Typesense

`index` writes rebuildable docs with:

- artifact/schema/model/chunk-strategy fields
- speaker facets
- start/end ms
- source date/path
- provenance back to manifest/canonical files
- built-in local auto-embedding field config (`ts/e5-small`)

Import requires:

```bash
export TYPESENSE_URL=http://localhost:8108
export TYPESENSE_API_KEY=...
bun src/cli.ts index .transcript-rig-work/<artifact-id>
```

Without those env vars, docs are generated locally and import is skipped.

## v1 limitations

- Forced alignment is not enabled by default. The project does not claim Whisper native word timestamps are forced aligned.
- WhisperX alignment helper is scaffolded but fails closed until validated on this Mac + model combo.
- `resume` reuses local materialized source/audio and deterministic artifact IDs, but stage-level skip/continue is basic in v1.
- `run` can take a long damn time for 100-minute meetings; do not start it without approval.
