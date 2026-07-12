import { describe, expect, test } from "bun:test";
import { chunkTurns } from "../src/core/chunk";
import { artifactId, chunkId, configDigest, stableJson } from "../src/core/ids";
import { makeCaptionCues, renderSrt, wordsToTurns } from "../src/core/render";
import { mapDiarizedSpeaker } from "../src/commands/run";
import { parseSource } from "../src/core/source";
import { applySpeakerMap } from "../src/core/speakers";
import { assertResumeTransition, nextStage } from "../src/core/state";
import { chunkToTypesenseDocument } from "../src/core/typesense";
import {
  defaultConfig,
  type Manifest,
  type Turn,
  type Word,
} from "../src/schemas/types";

test("stable IDs do not depend on object key order", () => {
  expect(stableJson({ b: 2, a: 1 })).toBe(stableJson({ a: 1, b: 2 }));
  const source = {
    uri: "ssh://three-body/path",
    kind: "ssh" as const,
    host: "three-body",
    path: "/path",
  };
  expect(artifactId(source, defaultConfig)).toBe(
    artifactId(source, defaultConfig),
  );
  expect(configDigest(defaultConfig)).toMatch(/^cfg_/);
});

test("corrects the malformed source date without mutating its path", () => {
  const source = parseSource(
    "ssh://three-body/volume1/badass-media/joel/meetings/20236-06-23-kent-theo-joel-winning-on-youtube",
  );
  expect(source.path).toContain("20236-06-23");
  expect(source.correctedDate).toBe("2026-06-23");
});

test("speaker assignment uses overlap, nearest turn, then unassigned", () => {
  const rows = [
    { startMs: 1000, endMs: 2000, speaker: "SPEAKER_00" },
    { startMs: 2000, endMs: 3000, speaker: "SPEAKER_01" },
  ];
  expect(mapDiarizedSpeaker(rows, 1800, 2200)).toBe("REMOTE_00");
  expect(mapDiarizedSpeaker(rows, 3100, 3200)).toBe("REMOTE_01");
  expect(mapDiarizedSpeaker(rows, 5000, 5100)).toBe("REMOTE_UNASSIGNED");
});

test("caption rendering respects speaker changes and duration bounds", () => {
  const words: Word[] = [
    {
      id: "w1",
      sourceId: "s",
      startMs: 0,
      endMs: 300,
      text: "Hello",
      speaker: "Joel",
    },
    {
      id: "w2",
      sourceId: "s",
      startMs: 350,
      endMs: 700,
      text: "there.",
      speaker: "Joel",
    },
    {
      id: "w3",
      sourceId: "s",
      startMs: 800,
      endMs: 1100,
      text: "Remote",
      speaker: "REMOTE_00",
    },
  ];
  const cues = makeCaptionCues(words, { maxChars: 80 });
  expect(cues).toHaveLength(2);
  expect(renderSrt(cues)).toContain("Joel: Hello there.");
  expect(renderSrt(cues)).toContain("REMOTE_00: Remote");
});

test("speaker map rerenders labels without changing timings", () => {
  const turns = wordsToTurns([
    {
      id: "w1",
      sourceId: "s",
      startMs: 10,
      endMs: 20,
      text: "hi",
      speaker: "REMOTE_00",
    },
  ]);
  const mapped = applySpeakerMap(turns, {
    schemaVersion: "transcript-rig.speaker-map.v1",
    speakers: { REMOTE_00: "Kent" },
  });
  expect(mapped[0].speaker).toBe("Kent");
  expect(mapped[0].startMs).toBe(10);
});

test("chunking creates stable provenance-rich chunks", () => {
  const turns: Turn[] = Array.from({ length: 8 }, (_, i) => ({
    id: `t${i}`,
    startMs: i * 1000,
    endMs: i * 1000 + 900,
    speaker: i % 2 ? "REMOTE_00" : "Joel",
    text: "word ".repeat(80).trim(),
    wordIds: [`w${i}`],
  }));
  const chunks = chunkTurns({
    turns,
    artifactId: "artifact",
    sourceId: "src",
    sourcePath: "/source",
    wordsPath: "w",
    turnsPath: "t",
    targetMin: 100,
    targetMax: 220,
    overlapTurns: 0,
  });
  expect(chunks.length).toBeGreaterThan(1);
  expect(chunks[0].id).toBe(
    chunkId("src", "artifact", 0, "turn-window-300-500-tokens-v1"),
  );
  expect(chunks[0].provenance.words).toBe("w");
});

test("resume transitions are explicit", () => {
  expect(nextStage("discovered", false)).toBe("staged");
  expect(nextStage("exported", false)).toBe("complete");
  expect(nextStage("exported", true)).toBe("indexed");
  expect(() => assertResumeTransition("staged", "merged")).toThrow(
    "invalid transition",
  );
});

test("Typesense document includes version/provenance fields and collision-safe id", () => {
  const manifest: Manifest = {
    schemaVersion: "transcript-rig.manifest.v1",
    artifactId: "artifactA",
    sourceId: "sourceA",
    source: { uri: "ssh://h/source", kind: "ssh", host: "h", path: "/source" },
    participants: ["Joel"],
    visibility: "private",
    originatingSystem: "three-body-ssh",
    storageLocation: "three-body",
    authoritativePath: "/source",
    localityHost: "flagg",
    mountContract:
      "flagg:/Volumes/badass-media<-nfs-10gbe->three-body:/volume1/badass-media",
    allowedTransport: ["mounted-nfs-10gbe"],
    forbiddenTransport: ["ssh-stage", "local-raw-copy", "raw-media-upload"],
    blockers: [],
    derivationChain: ["asr", "diarization"],
    lifecycle: { status: "active", supersedes: [] },
    configDigest: "cfg",
    modelDigest: "model",
    createdAt: "now",
    media: [],
    layout: { root: "/artifact", pointer: "/current" },
    warnings: [],
  };
  const doc = chunkToTypesenseDocument(
    {
      id: "chunkA",
      artifactId: "artifactA",
      schemaVersion: "transcript-rig.chunk.v1",
      strategy: "turn-window-300-500-tokens-v1",
      sourcePath: "/source",
      startMs: 1,
      endMs: 2,
      speakers: ["Joel"],
      turnIds: ["t1"],
      text: "Joel: hi",
      provenance: { words: "w", turns: "t" },
    },
    manifest,
  );
  expect(doc.id).toBe("ssh://h/source:artifactA:chunkA");
  expect(doc.modelDigest).toBe("model");
  expect(doc.speakers).toEqual(["Joel"]);
});
