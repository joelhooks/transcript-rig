import type { AnalysisChunk, Turn } from "../schemas/types";
import { chunkId } from "./ids";

export function chunkTurns(args: {
  turns: Turn[];
  artifactId: string;
  sourceId: string;
  sourcePath: string;
  sourceDate?: string;
  wordsPath: string;
  turnsPath: string;
  targetMin?: number;
  targetMax?: number;
  overlapTurns?: number;
}): AnalysisChunk[] {
  const strategy = "turn-window-300-500-tokens-v1" as const;
  const min = args.targetMin ?? 300;
  const max = args.targetMax ?? 500;
  const overlap = args.overlapTurns ?? 1;
  const chunks: AnalysisChunk[] = [];
  let i = 0;
  while (i < args.turns.length) {
    const start = i;
    let tokenCount = 0;
    const selected: Turn[] = [];
    while (
      i < args.turns.length &&
      (tokenCount < min || tokenCount + countTokens(args.turns[i].text) <= max)
    ) {
      selected.push(args.turns[i]);
      tokenCount += countTokens(args.turns[i].text);
      i++;
      if (tokenCount >= max) break;
    }
    if (selected.length === 0) break;
    chunks.push({
      id: chunkId(args.sourceId, args.artifactId, chunks.length, strategy),
      artifactId: args.artifactId,
      schemaVersion: "transcript-rig.chunk.v1",
      strategy,
      sourcePath: args.sourcePath,
      sourceDate: args.sourceDate,
      startMs: selected[0].startMs,
      endMs: selected.at(-1)!.endMs,
      speakers: [...new Set(selected.map((t) => t.speaker))].sort(),
      turnIds: selected.map((t) => t.id),
      text: selected.map((t) => `${t.speaker}: ${t.text}`).join("\n"),
      provenance: { words: args.wordsPath, turns: args.turnsPath },
    });
    i = Math.max(i - overlap, start + selected.length);
    if (i <= start) i = start + selected.length;
  }
  return chunks;
}

export function countTokens(text: string): number {
  return text.trim() ? text.trim().split(/\s+/).length : 0;
}
