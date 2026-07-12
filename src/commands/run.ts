import { mkdir } from "node:fs/promises";
import { basename, join } from "node:path";
import { execa } from "execa";
import { chunkTurns } from "../core/chunk";
import {
  artifactId,
  configDigest,
  modelDigest,
  shortHash,
  sourceIdentity,
} from "../core/ids";
import {
  localWorkRoot,
  publishDirectoryLocal,
  publishDirectorySsh,
  readJson,
  writeJsonAtomic,
  writeJsonl,
  writeTextAtomic,
} from "../core/io";
import {
  makeCaptionCues,
  renderSrt,
  renderTranscriptMarkdown,
  renderTsv,
  renderTxt,
  renderVtt,
  wordsToTurns,
} from "../core/render";
import {
  artifactRoot,
  discoverFiles,
  enrichMetadata,
  parseSource,
} from "../core/source";
import {
  advanceState,
  lifecycleOrder,
  persistStateAtomic,
} from "../core/state";
import { indexArtifact } from "./index";
import { chunkToTypesenseDocument } from "../core/typesense";
import {
  defaultConfig,
  type JobState,
  type Manifest,
  type MediaFile,
  type Turn,
  type Word,
} from "../schemas/types";

export async function runPipeline(
  sourceInput: string,
  opts: {
    publish: boolean;
    index: boolean;
    until?: string;
    noInference?: boolean;
  } = {
    publish: false,
    index: false,
  },
): Promise<JobState> {
  const source = parseSource(sourceInput);
  const id = artifactId(source, defaultConfig);
  const root = localWorkRoot(id);
  await mkdir(root, { recursive: true });
  const statePath = join(root, "state.v1.json");
  let state: JobState = (await Bun.file(statePath).exists())
    ? await readJson<JobState>(statePath)
    : {
        schemaVersion: "transcript-rig.state.v1",
        jobId: `job_${id}`,
        artifactId: id,
        stage: "discovered",
        updatedAt: new Date().toISOString(),
        source,
        publish: opts.publish,
        index: opts.index,
        claimChecks: {},
        history: [
          {
            stage: "discovered",
            at: new Date().toISOString(),
            note: "job created",
          },
        ],
      };
  if (state.stage === "complete") return state;
  if (state.stage === "failed" || state.stage === "cancelled") {
    state = {
      ...state,
      stage: state.resumeStage ?? "discovered",
      resumeStage: undefined,
      error: undefined,
    };
  }
  state = {
    ...state,
    publish: opts.publish,
    index: opts.index,
    updatedAt: new Date().toISOString(),
  };
  await persistStateAtomic(statePath, state);

  const media = await enrichMetadata(
    source,
    await discoverFiles(source, defaultConfig),
    { hash: true },
  );
  const manifest = manifestFor(sourceInput, media, root);
  let words: Word[] = [];
  let turns: Turn[] = [];

  try {
    if (!isAtLeast(state.stage, "staged")) {
      await writeJsonAtomic(join(root, "manifest.v1.json"), manifest);
      state = advanceState(
        state,
        "staged",
        "manifest and source metadata written",
      );
      state.claimChecks.manifest = join(root, "manifest.v1.json");
      await persistStateAtomic(statePath, state);
    }
    if (opts.until === "staged") return state;

    if (!isAtLeast(state.stage, "transcribed")) {
      await transcribe(media, root, Boolean(opts.noInference));
      state = advanceState(state, "transcribed", "raw ASR outputs written");
      state.claimChecks.asr = join(root, "raw", "asr");
      await persistStateAtomic(statePath, state);
    }
    if (opts.until === "transcribed") return state;

    if (!isAtLeast(state.stage, "diarized")) {
      await diarize(media, root, Boolean(opts.noInference));
      state = advanceState(
        state,
        "diarized",
        "raw diarization outputs written",
      );
      state.claimChecks.diarization = join(root, "raw", "diarization");
      await persistStateAtomic(statePath, state);
    }
    if (opts.until === "diarized") return state;

    if (!isAtLeast(state.stage, "merged")) {
      words = await mergeWords(media, root);
      turns = wordsToTurns(words);
      await writeJsonl(join(root, "canonical", "words.v1.jsonl"), words);
      await writeJsonl(join(root, "canonical", "turns.v1.jsonl"), turns);
      state = advanceState(
        state,
        "merged",
        "canonical words and turns written",
      );
      state.claimChecks.words = join(root, "canonical", "words.v1.jsonl");
      state.claimChecks.turns = join(root, "canonical", "turns.v1.jsonl");
      await persistStateAtomic(statePath, state);
    } else {
      words = await readJsonl<Word>(join(root, "canonical", "words.v1.jsonl"));
      turns = await readJsonl<Turn>(join(root, "canonical", "turns.v1.jsonl"));
    }
    if (opts.until === "merged") return state;

    if (!isAtLeast(state.stage, "exported")) {
      await exportEditorial(root, words, turns);
      state = advanceState(
        state,
        "exported",
        "editorial and caption outputs written",
      );
      state.claimChecks.editorial = join(root, "editorial");
      await persistStateAtomic(statePath, state);
    }
    if (opts.until === "exported") return state;

    // Analysis artifacts are part of every successful transcript. Typesense
    // import remains an explicit, rebuildable side effect.
    await writeIndexDocs(root, manifest, turns);
    state.claimChecks.analysisChunks = join(
      root,
      "analysis",
      "chunks.v1.jsonl",
    );
    state.claimChecks.indexDocs = join(
      root,
      "analysis",
      "typesense-documents.v1.jsonl",
    );
    await persistStateAtomic(statePath, state);

    if (opts.index && !isAtLeast(state.stage, "indexed")) {
      const indexed = await indexArtifact(root);
      if (!indexed.imported) {
        throw new Error(
          "--index requires TYPESENSE_URL and TYPESENSE_API_KEY; documents were generated but not imported",
        );
      }
      state = advanceState(
        state,
        "indexed",
        `${indexed.docs} chunks imported to Typesense`,
      );
      await persistStateAtomic(statePath, state);
    }

    await writeJsonAtomic(
      join(root, "quality", "report.v1.json"),
      qualityReport(manifest),
    );
    if (!isAtLeast(state.stage, "complete")) {
      state = advanceState(state, "complete", "pipeline complete");
      await persistStateAtomic(statePath, state);
    }

    if (opts.publish) await publish(manifest, root);
    return state;
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    const failed: JobState = {
      ...state,
      resumeStage: state.stage,
      stage: "failed",
      error: message,
      updatedAt: new Date().toISOString(),
      history: [
        ...state.history,
        { stage: "failed", at: new Date().toISOString(), note: message },
      ],
    };
    await persistStateAtomic(statePath, failed);
    throw error;
  }
}

function isAtLeast(
  stage: JobState["stage"],
  target: JobState["stage"],
): boolean {
  if (stage === "failed" || stage === "cancelled") return false;
  return lifecycleOrder.indexOf(stage) >= lifecycleOrder.indexOf(target);
}

export function manifestFor(
  sourceInput: string,
  media: MediaFile[],
  root: string,
): Manifest {
  const source = parseSource(sourceInput);
  const id = artifactId(source, defaultConfig);
  const warnings: string[] = [];
  if (source.correctedDate)
    warnings.push(
      `source path preserves typo; corrected sourceDate metadata set to ${source.correctedDate}`,
    );
  if (defaultConfig.alignment.mode === "disabled")
    warnings.push(
      "forced alignment disabled in v1; ASR words are native mlx_whisper word timestamps, not claimed as forced aligned",
    );
  return {
    schemaVersion: "transcript-rig.manifest.v1",
    artifactId: id,
    sourceId: `source_${shortHash(sourceIdentity(source), 24)}`,
    source,
    sourceDate: source.correctedDate,
    participants: source.path.includes("kent-theo-joel")
      ? ["Kent", "Theo", "Joel"]
      : [],
    visibility: "private",
    originatingSystem:
      source.kind === "local" ? "flagg-mounted-nas" : "three-body-ssh",
    storageLocation: "three-body",
    authoritativePath: source.path,
    localityHost: "flagg",
    mountContract:
      "flagg:/Volumes/badass-media<-nfs-10gbe->three-body:/volume1/badass-media",
    allowedTransport: ["mounted-nfs-10gbe"],
    forbiddenTransport: ["ssh-stage", "local-raw-copy", "raw-media-upload"],
    blockers: [],
    derivationChain: [
      defaultConfig.asr.model,
      defaultConfig.diarization.model,
      "transcript-rig.merge.v1",
      "transcript-rig.editorial.v1",
      "transcript-rig.analysis-chunks.v1",
    ],
    lifecycle: { status: "active", supersedes: [] },
    configDigest: configDigest(defaultConfig),
    modelDigest: modelDigest(defaultConfig),
    createdAt: new Date().toISOString(),
    media,
    layout: {
      root,
      pointer: `${source.path}/derived/transcripts/current.v1.json`,
    },
    warnings,
  };
}

/**
 * True when `path` exists, parses as JSON, and carries at least one ASR
 * segment. Used as the per-track claim-check so `transcribe()` never
 * re-launches mlx_whisper over output already produced (by this pipeline or
 * by an external/manual recovery) at the same location.
 */
export async function hasValidAsrOutput(path: string): Promise<boolean> {
  const file = Bun.file(path);
  if (!(await file.exists())) return false;
  try {
    const asr = JSON.parse(await file.text());
    return Array.isArray(asr?.segments) && asr.segments.length > 0;
  } catch {
    return false;
  }
}

/**
 * Pure decision for the per-track ASR step. Kept separate from `transcribe()`
 * so the resume/no-inference guard is exhaustively testable without spawning
 * mlx_whisper or touching a filesystem.
 */
export function planAsrAction(
  hasValid: boolean,
  noInference: boolean,
): "skip" | "run" | "throw" {
  if (hasValid) return "skip";
  return noInference ? "throw" : "run";
}

/** Same shape as {@link planAsrAction}, for the diarization step. */
export function planDiarizeAction(
  hasOutput: boolean,
  noInference: boolean,
): "skip" | "run" | "throw" {
  if (hasOutput) return "skip";
  return noInference ? "throw" : "run";
}

async function transcribe(
  media: MediaFile[],
  root: string,
  noInference: boolean,
): Promise<void> {
  for (const item of media.filter((m) => m.role !== "ignored")) {
    const out = join(root, "raw", "asr", item.sourceId);
    const asrPath = join(out, "asr.json");
    const action = planAsrAction(
      await hasValidAsrOutput(asrPath),
      noInference,
    );
    if (action === "skip") continue;
    if (action === "throw") {
      throw new Error(`inference_required: asr missing for ${item.sourceId}`);
    }
    const localAudio = await materializeSourceFile(item, root);
    await mkdir(out, { recursive: true });
    await execa(
      "mlx_whisper",
      [
        localAudio,
        "--model",
        defaultConfig.asr.model,
        "--word-timestamps",
        "True",
        "--language",
        "en",
        "--output-format",
        "json",
        "--output-dir",
        out,
        "--output-name",
        "asr",
        // Anti-hallucination-loop flags (see joelclaw transcription v2):
        // conditioning on previous text is the loop's feedback mechanism.
        "--condition-on-previous-text",
        "False",
        "--hallucination-silence-threshold",
        "2",
      ],
      { timeout: 1000 * 60 * 120 },
    );
  }
}

async function diarize(
  media: MediaFile[],
  root: string,
  noInference: boolean,
): Promise<void> {
  for (const item of media.filter((m) => m.role === "diarize")) {
    const output = join(root, "raw", "diarization", `${item.sourceId}.jsonl`);
    const prepared = join(
      root,
      "raw",
      "diarization",
      `${item.sourceId}.16khz-mono.wav`,
    );
    const existingOutput = Bun.file(output);
    const hasOutput =
      (await existingOutput.exists()) && existingOutput.size > 0;
    const action = planDiarizeAction(hasOutput, noInference);
    if (action === "skip") continue;
    if (action === "throw") {
      throw new Error(
        `inference_required: diarization missing for ${item.sourceId}`,
      );
    }
    const localAudio = await materializeSourceFile(item, root);
    if (!(await Bun.file(prepared).exists())) {
      await mkdir(join(root, "raw", "diarization"), { recursive: true });
      await execa("ffmpeg", [
        "-v",
        "error",
        "-i",
        localAudio,
        "-ac",
        "1",
        "-ar",
        "16000",
        prepared,
      ]);
    }
    await execa(
      "uv",
      [
        "run",
        "python",
        "python/transcript_rig/diarize.py",
        prepared,
        "--output",
        output,
        "--min-speakers",
        String(item.expectedSpeakers ?? 2),
        "--max-speakers",
        String(item.expectedSpeakers ?? 2),
      ],
      // Full-length meetings can exceed two hours on Apple Silicon CPU.
      // Inngest owns orchestration; this guard only prevents an actually wedged
      // local process from running forever.
      { timeout: 1000 * 60 * 60 * 6 },
    );
  }
}

async function materializeSourceFile(
  item: MediaFile,
  root: string,
): Promise<string> {
  const local = join(
    root,
    "raw",
    "source",
    `${item.sourceId}-${basename(item.path)}`,
  );
  if (!item.uri.startsWith("ssh://")) {
    // Flagg reads mounted NAS media directly over 10GbE. Raw source remains
    // immutable and authoritative; only claim-check outputs are local.
    return item.path;
  }
  if (await Bun.file(local).exists()) return local;
  await mkdir(join(root, "raw", "source"), { recursive: true });
  const match = item.uri.match(/^ssh:\/\/([^/]+)(\/.*)$/);
  if (!match) throw new Error(`invalid ssh uri ${item.uri}`);
  await execa("rsync", [`${match[1]}:${match[2]}`, local]);
  return local;
}

async function mergeWords(media: MediaFile[], root: string): Promise<Word[]> {
  const words: Word[] = [];
  for (const item of media.filter((m) => m.role !== "ignored")) {
    const asr = await readJson<any>(
      join(root, "raw", "asr", item.sourceId, "asr.json"),
    );
    const diarization =
      item.role === "diarize"
        ? await readJsonl<{ startMs: number; endMs: number; speaker: string }>(
            join(root, "raw", "diarization", `${item.sourceId}.jsonl`),
          ).catch(() => [])
        : [];
    for (const seg of asr.segments ?? []) {
      for (const w of seg.words ?? []) {
        const startMs = Math.max(0, Math.round(Number(w.start) * 1000));
        const endMs = Math.max(startMs, Math.round(Number(w.end) * 1000));
        const text = String(w.word ?? w.text ?? "").trim();
        if (!text) continue;
        words.push({
          id: `word_${words.length.toString().padStart(8, "0")}`,
          sourceId: item.sourceId,
          startMs,
          endMs,
          text,
          speaker:
            item.speaker ?? mapDiarizedSpeaker(diarization, startMs, endMs),
          confidence:
            typeof w.probability === "number" ? w.probability : undefined,
        });
      }
    }
  }
  return words.sort(
    (a, b) => a.startMs - b.startMs || a.id.localeCompare(b.id),
  );
}

export function mapDiarizedSpeaker(
  rows: { startMs: number; endMs: number; speaker: string }[],
  startMs: number,
  endMs: number,
): string {
  const midpoint = startMs + (endMs - startMs) / 2;
  let row = rows
    .map((candidate) => ({
      candidate,
      overlap: Math.max(
        0,
        Math.min(endMs, candidate.endMs) - Math.max(startMs, candidate.startMs),
      ),
    }))
    .sort((a, b) => b.overlap - a.overlap)[0];

  if (!row || row.overlap === 0) {
    const nearest = rows
      .map((candidate) => ({
        candidate,
        distance:
          midpoint < candidate.startMs
            ? candidate.startMs - midpoint
            : midpoint > candidate.endMs
              ? midpoint - candidate.endMs
              : 0,
      }))
      .sort((a, b) => a.distance - b.distance)[0];
    if (!nearest || nearest.distance > 1000) return "REMOTE_UNASSIGNED";
    row = { candidate: nearest.candidate, overlap: 0 };
  }

  const match = row.candidate.speaker.match(/(\d+)$/);
  return match
    ? `REMOTE_${String(Number(match[1])).padStart(2, "0")}`
    : "REMOTE_UNASSIGNED";
}

async function exportEditorial(
  root: string,
  words: Word[],
  turns: Turn[],
): Promise<void> {
  const cues = makeCaptionCues(words);
  await writeTextAtomic(
    join(root, "editorial", "transcript.md"),
    renderTranscriptMarkdown(turns),
  );
  await writeTextAtomic(
    join(root, "editorial", "transcript.txt"),
    renderTxt(turns),
  );
  await writeTextAtomic(
    join(root, "editorial", "transcript.srt"),
    renderSrt(cues),
  );
  await writeTextAtomic(
    join(root, "editorial", "transcript.vtt"),
    renderVtt(cues),
  );
  await writeTextAtomic(
    join(root, "editorial", "transcript.tsv"),
    renderTsv(turns),
  );
}

async function writeIndexDocs(
  root: string,
  manifest: Manifest,
  turns: Turn[],
): Promise<void> {
  const chunks = chunkTurns({
    turns,
    artifactId: manifest.artifactId,
    sourceId: manifest.media[0]?.sourceId ?? manifest.artifactId,
    sourcePath: manifest.source.path,
    sourceDate: manifest.sourceDate,
    wordsPath: "canonical/words.v1.jsonl",
    turnsPath: "canonical/turns.v1.jsonl",
  });
  await writeJsonl(join(root, "analysis", "chunks.v1.jsonl"), chunks);
  await writeJsonl(
    join(root, "analysis", "typesense-documents.v1.jsonl"),
    chunks.map((chunk) => chunkToTypesenseDocument(chunk, manifest)),
  );
}

function qualityReport(manifest: Manifest): unknown {
  return {
    schemaVersion: "transcript-rig.quality.v1",
    artifactId: manifest.artifactId,
    warnings: manifest.warnings,
    alignment: {
      forcedAlignment: false,
      note: "alignment.mode disabled; native mlx_whisper word timestamps only",
    },
  };
}

async function publish(manifest: Manifest, localRoot: string): Promise<void> {
  const destination = artifactRoot(manifest.source, manifest.artifactId);
  if (manifest.source.kind === "local") {
    await publishDirectoryLocal(localRoot, destination);
  } else {
    if (!manifest.source.host) throw new Error("ssh source missing host");
    await publishDirectorySsh(localRoot, manifest.source.host, destination);
  }
  const pointer = {
    schemaVersion: "transcript-rig.current.v1",
    artifactId: manifest.artifactId,
    manifest: `${artifactRoot(manifest.source, manifest.artifactId)}/manifest.v1.json`,
    updatedAt: new Date().toISOString(),
  };
  const tmp = join(localRoot, "current.v1.json");
  await writeJsonAtomic(tmp, pointer);
  if (manifest.source.kind === "local") {
    await writeJsonAtomic(
      `${manifest.source.path}/derived/transcripts/current.v1.json`,
      pointer,
    );
  } else {
    await execa("rsync", [
      tmp,
      `${manifest.source.host}:${manifest.source.path}/derived/transcripts/current.v1.json`,
    ]);
  }
}

async function readJsonl<T>(path: string): Promise<T[]> {
  const text = await Bun.file(path).text();
  return text.trim()
    ? text
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as T)
    : [];
}
