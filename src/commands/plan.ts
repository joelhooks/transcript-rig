import { artifactId } from "../core/ids";
import {
  artifactRoot,
  discoverFiles,
  enrichMetadata,
  parseSource,
} from "../core/source";
import { defaultConfig, type Manifest } from "../schemas/types";
import { manifestFor } from "./run";

export async function plan(sourceInput: string): Promise<Manifest> {
  const source = parseSource(sourceInput);
  const id = artifactId(source, defaultConfig);
  const media = await enrichMetadata(
    source,
    await discoverFiles(source, defaultConfig),
    { hash: false },
  );
  const root = artifactRoot(source, id);
  const manifest = manifestFor(sourceInput, media, root);
  const ignored = media
    .filter((m) => m.role === "ignored")
    .map((m) => m.basename);
  if (ignored.length) {
    manifest.warnings.push(
      `ignored non-transcription media: ${ignored.join(", ")}`,
    );
  }
  return manifest;
}
