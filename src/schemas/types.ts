import { z } from "zod";

export const StageSchema = z.enum([
  "discovered",
  "staged",
  "transcribed",
  "diarized",
  "merged",
  "exported",
  "indexed",
  "complete",
  "failed",
  "cancelled",
]);
export type Stage = z.infer<typeof StageSchema>;

export const SourceSchema = z.object({
  uri: z.string(),
  kind: z.enum(["local", "ssh"]),
  host: z.string().optional(),
  path: z.string(),
  correctedDate: z.string().optional(),
});
export type SourceRef = z.infer<typeof SourceSchema>;

export const RigConfigSchema = z.object({
  schemaVersion: z.literal("transcript-rig.config.v1"),
  asr: z.object({
    engine: z.literal("mlx_whisper"),
    model: z.literal("mlx-community/whisper-large-v3-mlx"),
    wordTimestamps: z.literal(true),
  }),
  diarization: z.object({
    engine: z.literal("pyannote"),
    model: z.literal("pyannote/speaker-diarization-community-1"),
    exclusive: z.boolean().default(true),
    minSpeakers: z.number().int().positive().optional(),
    maxSpeakers: z.number().int().positive().optional(),
  }),
  alignment: z.object({
    mode: z.enum(["disabled", "whisperx-local"]).default("disabled"),
    warnWhenDisabled: z.boolean().default(true),
  }),
  meetingShape: z.object({
    knownSpeakerFiles: z
      .record(z.string())
      .default({ "channel-3-microphone-0.m4a": "Joel" }),
    diarizeFiles: z
      .record(z.object({ speakers: z.number().int().positive() }))
      .default({
        "channel-1-system-audio-0.m4a": { speakers: 2 },
      }),
    excludeGlobs: z
      .array(z.string())
      .default(["*.mp4", "*display*", "*screen*"]),
  }),
});
export type RigConfig = z.infer<typeof RigConfigSchema>;

export const defaultConfig: RigConfig = RigConfigSchema.parse({
  schemaVersion: "transcript-rig.config.v1",
  asr: {
    engine: "mlx_whisper",
    model: "mlx-community/whisper-large-v3-mlx",
    wordTimestamps: true,
  },
  diarization: {
    engine: "pyannote",
    model: "pyannote/speaker-diarization-community-1",
    exclusive: true,
    minSpeakers: 2,
    maxSpeakers: 2,
  },
  alignment: { mode: "disabled", warnWhenDisabled: true },
  meetingShape: {},
});

export const MediaFileSchema = z.object({
  sourceId: z.string(),
  uri: z.string(),
  path: z.string(),
  basename: z.string(),
  sha256: z.string().optional(),
  ffprobe: z.unknown().optional(),
  role: z.enum(["known-speaker", "diarize", "ignored", "media"]),
  speaker: z.string().optional(),
  expectedSpeakers: z.number().optional(),
});
export type MediaFile = z.infer<typeof MediaFileSchema>;

export const ManifestSchema = z.object({
  schemaVersion: z.literal("transcript-rig.manifest.v1"),
  artifactId: z.string(),
  sourceId: z.string(),
  source: SourceSchema,
  sourceDate: z.string().optional(),
  participants: z.array(z.string()),
  visibility: z.literal("private"),
  originatingSystem: z.string(),
  storageLocation: z.literal("three-body"),
  authoritativePath: z.string(),
  localityHost: z.literal("flagg"),
  mountContract: z.literal(
    "flagg:/Volumes/badass-media<-nfs-10gbe->three-body:/volume1/badass-media",
  ),
  allowedTransport: z.array(z.literal("mounted-nfs-10gbe")),
  forbiddenTransport: z.array(
    z.enum(["ssh-stage", "local-raw-copy", "raw-media-upload"]),
  ),
  blockers: z.array(
    z.object({
      code: z.enum(["mount_unavailable"]),
      message: z.string(),
      retryable: z.boolean(),
    }),
  ),
  derivationChain: z.array(z.string()),
  lifecycle: z.object({
    status: z.enum(["active", "superseded", "tombstoned"]),
    supersedes: z.array(z.string()),
  }),
  configDigest: z.string(),
  modelDigest: z.string(),
  createdAt: z.string(),
  media: z.array(MediaFileSchema),
  layout: z.object({ root: z.string(), pointer: z.string() }),
  warnings: z.array(z.string()),
});
export type Manifest = z.infer<typeof ManifestSchema>;

export const JobStateSchema = z.object({
  schemaVersion: z.literal("transcript-rig.state.v1"),
  jobId: z.string(),
  artifactId: z.string(),
  stage: StageSchema,
  updatedAt: z.string(),
  source: SourceSchema,
  publish: z.boolean(),
  index: z.boolean(),
  claimChecks: z.record(z.string()),
  error: z.string().optional(),
  resumeStage: StageSchema.optional(),
  history: z.array(
    z.object({
      stage: StageSchema,
      at: z.string(),
      note: z.string().optional(),
    }),
  ),
});
export type JobState = z.infer<typeof JobStateSchema>;

export const WordSchema = z.object({
  id: z.string(),
  sourceId: z.string(),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
  text: z.string(),
  speaker: z.string(),
  confidence: z.number().optional(),
});
export type Word = z.infer<typeof WordSchema>;

export const TurnSchema = z.object({
  id: z.string(),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
  speaker: z.string(),
  text: z.string(),
  wordIds: z.array(z.string()),
});
export type Turn = z.infer<typeof TurnSchema>;

export const ChunkSchema = z.object({
  id: z.string(),
  artifactId: z.string(),
  schemaVersion: z.literal("transcript-rig.chunk.v1"),
  strategy: z.literal("turn-window-300-500-tokens-v1"),
  sourcePath: z.string(),
  sourceDate: z.string().optional(),
  startMs: z.number().int().nonnegative(),
  endMs: z.number().int().nonnegative(),
  speakers: z.array(z.string()),
  turnIds: z.array(z.string()),
  text: z.string(),
  provenance: z.object({ words: z.string(), turns: z.string() }),
});
export type AnalysisChunk = z.infer<typeof ChunkSchema>;
