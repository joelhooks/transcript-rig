import { readFile } from "node:fs/promises";
import type { Turn, Word } from "../schemas/types";

export type SpeakerMap = {
  schemaVersion: "transcript-rig.speaker-map.v1";
  speakers: Record<string, string>;
};

export async function loadSpeakerMap(path: string): Promise<SpeakerMap> {
  const parsed = JSON.parse(await readFile(path, "utf8")) as SpeakerMap;
  if (parsed.schemaVersion !== "transcript-rig.speaker-map.v1")
    throw new Error("speaker map must be transcript-rig.speaker-map.v1");
  return parsed;
}

export function applySpeakerMap<T extends Word | Turn>(
  items: T[],
  map: SpeakerMap,
): T[] {
  return items.map((item) => ({
    ...item,
    speaker: map.speakers[item.speaker] ?? item.speaker,
  }));
}

export function remoteSpeaker(index: number): string {
  return `REMOTE_${index.toString().padStart(2, "0")}`;
}
