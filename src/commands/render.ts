import { join } from "node:path";
import { readJsonl, writeJsonl, writeTextAtomic } from "../core/io";
import {
  makeCaptionCues,
  renderSrt,
  renderTranscriptMarkdown,
  renderTsv,
  renderTxt,
  renderVtt,
  wordsToTurns,
} from "../core/render";
import { applySpeakerMap, loadSpeakerMap } from "../core/speakers";
import type { Turn, Word } from "../schemas/types";

export async function renderArtifact(
  artifactRoot: string,
  opts: { speakerMap?: string } = {},
): Promise<string[]> {
  let words = await readJsonl<Word>(
    join(artifactRoot, "canonical", "words.v1.jsonl"),
  );
  let turns = await readJsonl<Turn>(
    join(artifactRoot, "canonical", "turns.v1.jsonl"),
  ).catch(() => wordsToTurns(words));
  if (opts.speakerMap) {
    const map = await loadSpeakerMap(opts.speakerMap);
    words = applySpeakerMap(words, map);
    turns = applySpeakerMap(turns, map);
    await writeJsonl(join(artifactRoot, "canonical", "turns.v1.jsonl"), turns);
  }
  const cues = makeCaptionCues(words);
  const written = [
    join(artifactRoot, "editorial", "transcript.md"),
    join(artifactRoot, "editorial", "transcript.txt"),
    join(artifactRoot, "editorial", "transcript.srt"),
    join(artifactRoot, "editorial", "transcript.vtt"),
    join(artifactRoot, "editorial", "transcript.tsv"),
  ];
  await writeTextAtomic(written[0], renderTranscriptMarkdown(turns));
  await writeTextAtomic(written[1], renderTxt(turns));
  await writeTextAtomic(written[2], renderSrt(cues));
  await writeTextAtomic(written[3], renderVtt(cues));
  await writeTextAtomic(written[4], renderTsv(turns));
  return written;
}
