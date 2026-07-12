import { createHash } from "node:crypto";
import { basename } from "node:path";
import type { RigConfig, SourceRef } from "../schemas/types";

export function stableJson(value: unknown): string {
  if (value === null || typeof value !== "object") return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(stableJson).join(",")}]`;
  const entries = Object.entries(value as Record<string, unknown>).sort(
    ([a], [b]) => a.localeCompare(b),
  );
  return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${stableJson(v)}`).join(",")}}`;
}

export function sha256Text(text: string): string {
  return createHash("sha256").update(text).digest("hex");
}

export function shortHash(text: string, length = 16): string {
  return sha256Text(text).slice(0, length);
}

export function configDigest(config: RigConfig): string {
  return `cfg_${shortHash(stableJson(config), 24)}`;
}

export function modelDigest(config: RigConfig): string {
  return `model_${shortHash(`${config.asr.engine}:${config.asr.model}:${config.diarization.engine}:${config.diarization.model}:${config.alignment.mode}`, 24)}`;
}

export function sourceIdentity(source: SourceRef): string {
  return `${source.kind}:${source.host ?? ""}:${source.path}`;
}

export function artifactId(source: SourceRef, config: RigConfig): string {
  const name = basename(source.path)
    .replace(/[^a-zA-Z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .toLowerCase();
  return `${name || "source"}_${shortHash(`${sourceIdentity(source)}:${configDigest(config)}:${modelDigest(config)}`, 20)}`;
}

export function sourceFileId(source: SourceRef, filePath: string): string {
  return `src_${shortHash(`${sourceIdentity(source)}:${filePath}`, 24)}`;
}

export function chunkId(
  sourceId: string,
  artifact: string,
  chunkIndex: number,
  strategy: string,
): string {
  return `chunk_${shortHash(`${sourceId}:${artifact}:${strategy}:${chunkIndex}`, 28)}`;
}
