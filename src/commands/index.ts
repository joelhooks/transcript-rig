import { join } from "node:path";
import Typesense from "typesense";
import { chunkTurns } from "../core/chunk";
import { readJson, readJsonl, writeJsonl } from "../core/io";
import { chunkToTypesenseDocument, collectionSchema } from "../core/typesense";
import type { Manifest, Turn } from "../schemas/types";

export async function buildIndexDocs(
  artifactRoot: string,
): Promise<Record<string, unknown>[]> {
  const manifest = await readJson<Manifest>(
    join(artifactRoot, "manifest.v1.json"),
  );
  const turns = await readJsonl<Turn>(
    join(artifactRoot, "canonical", "turns.v1.jsonl"),
  );
  const chunks = chunkTurns({
    turns,
    artifactId: manifest.artifactId,
    sourceId: manifest.media[0]?.sourceId ?? manifest.artifactId,
    sourcePath: manifest.source.path,
    sourceDate: manifest.sourceDate,
    wordsPath: "canonical/words.v1.jsonl",
    turnsPath: "canonical/turns.v1.jsonl",
  });
  await writeJsonl(join(artifactRoot, "analysis", "chunks.v1.jsonl"), chunks);
  const docs = chunks.map((chunk) => chunkToTypesenseDocument(chunk, manifest));
  await writeJsonl(
    join(artifactRoot, "analysis", "typesense-documents.v1.jsonl"),
    docs,
  );
  return docs;
}

export async function indexArtifact(
  artifactRoot: string,
): Promise<{ docs: number; imported: boolean }> {
  const docs = await buildIndexDocs(artifactRoot);
  const url = process.env.TYPESENSE_URL;
  const apiKey = process.env.TYPESENSE_API_KEY;
  if (!url || !apiKey) return { docs: docs.length, imported: false };
  const parsed = new URL(url);
  const client = new Typesense.Client({
    nodes: [
      {
        host: parsed.hostname,
        port: Number(parsed.port || (parsed.protocol === "https:" ? 443 : 80)),
        protocol: parsed.protocol.replace(":", ""),
      },
    ],
    apiKey,
    connectionTimeoutSeconds: 10,
  });
  await client
    .collections()
    .create(collectionSchema as any)
    .catch((error: any) => {
      if (!String(error).includes("already exists")) throw error;
    });
  await client
    .collections((collectionSchema as any).name)
    .documents()
    .import(docs as any[], { action: "upsert" });
  return { docs: docs.length, imported: true };
}
