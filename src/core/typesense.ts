import type { AnalysisChunk, Manifest } from "../schemas/types";

export const collectionSchema = {
  name: "transcript_chunks_v1",
  enable_nested_fields: true,
  fields: [
    { name: "id", type: "string" },
    { name: "artifactId", type: "string", facet: true },
    { name: "sourceId", type: "string", facet: true },
    { name: "title", type: "string" },
    { name: "participants", type: "string[]", facet: true },
    { name: "visibility", type: "string", facet: true },
    { name: "originatingSystem", type: "string", facet: true },
    { name: "storageLocation", type: "string", facet: true },
    { name: "localityHost", type: "string", facet: true },
    { name: "lifecycleStatus", type: "string", facet: true },
    { name: "schemaVersion", type: "string", facet: true },
    { name: "modelDigest", type: "string", facet: true },
    { name: "chunkStrategy", type: "string", facet: true },
    { name: "sourcePath", type: "string" },
    { name: "sourceDate", type: "string", facet: true, optional: true },
    { name: "speakers", type: "string[]", facet: true },
    { name: "startMs", type: "int64" },
    { name: "endMs", type: "int64" },
    { name: "text", type: "string" },
    {
      name: "embedding",
      type: "float[]",
      embed: {
        from: ["title", "text"],
        model_config: { model_name: "ts/e5-small" },
      },
    },
    { name: "provenance", type: "object" },
  ],
  default_sorting_field: "startMs",
} as const;

export function chunkToTypesenseDocument(
  chunk: AnalysisChunk,
  manifest: Manifest,
): Record<string, unknown> {
  return {
    id: `${manifest.source.uri}:${manifest.artifactId}:${chunk.id}`,
    artifactId: manifest.artifactId,
    sourceId: manifest.sourceId,
    title:
      manifest.source.path.split("/").filter(Boolean).at(-1) ??
      manifest.sourceId,
    participants: manifest.participants,
    visibility: manifest.visibility,
    originatingSystem: manifest.originatingSystem,
    storageLocation: manifest.storageLocation,
    localityHost: manifest.localityHost,
    lifecycleStatus: manifest.lifecycle.status,
    schemaVersion: chunk.schemaVersion,
    modelDigest: manifest.modelDigest,
    chunkStrategy: chunk.strategy,
    sourcePath: chunk.sourcePath,
    sourceDate: chunk.sourceDate,
    speakers: chunk.speakers,
    startMs: chunk.startMs,
    endMs: chunk.endMs,
    text: chunk.text,
    provenance: {
      ...chunk.provenance,
      manifest: `${manifest.layout.root}/manifest.v1.json`,
      artifactId: manifest.artifactId,
      sourceUri: manifest.source.uri,
      sourceHashes: manifest.media
        .filter((item) => item.sha256)
        .map((item) => `${item.basename}:${item.sha256}`),
      derivationChain: manifest.derivationChain,
      authoritativePath: manifest.authoritativePath,
      mountContract: manifest.mountContract,
      allowedTransport: manifest.allowedTransport,
      forbiddenTransport: manifest.forbiddenTransport,
    },
  };
}
