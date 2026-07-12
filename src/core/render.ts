import type { Turn, Word } from "../schemas/types";

export type CaptionCue = {
  index: number;
  startMs: number;
  endMs: number;
  speaker: string;
  text: string;
};

export function wordsToTurns(words: Word[]): Turn[] {
  const turns: Turn[] = [];
  let current: Turn | undefined;
  for (const word of words) {
    const needsNew =
      !current ||
      current.speaker !== word.speaker ||
      word.startMs - current.endMs > 1500;
    if (needsNew) {
      current = {
        id: `turn_${turns.length.toString().padStart(5, "0")}`,
        startMs: word.startMs,
        endMs: word.endMs,
        speaker: word.speaker,
        text: word.text,
        wordIds: [word.id],
      };
      turns.push(current);
    } else {
      const active = current;
      if (!active) throw new Error("internal caption turn state missing");
      active.endMs = word.endMs;
      active.text = joinText(active.text, word.text);
      active.wordIds.push(word.id);
    }
  }
  return turns;
}

export function renderTranscriptMarkdown(turns: Turn[]): string {
  return turns
    .map((t) => `**${t.speaker}** [${formatClock(t.startMs)}]\n\n${t.text}`)
    .join("\n\n");
}

export function renderTxt(turns: Turn[]): string {
  return turns
    .map((t) => `${t.speaker} [${formatClock(t.startMs)}]\n${t.text}`)
    .join("\n\n");
}

export function makeCaptionCues(
  words: Word[],
  opts: {
    maxChars?: number;
    maxDurationMs?: number;
    minDurationMs?: number;
  } = {},
): CaptionCue[] {
  const maxChars = opts.maxChars ?? 74;
  const maxDurationMs = opts.maxDurationMs ?? 7000;
  const minDurationMs = opts.minDurationMs ?? 900;
  const cues: CaptionCue[] = [];
  let cueWords: Word[] = [];
  const flush = () => {
    if (cueWords.length === 0) return;
    const startMs = cueWords[0].startMs;
    const endMs = Math.max(cueWords.at(-1)!.endMs, startMs + minDurationMs);
    cues.push({
      index: cues.length + 1,
      startMs,
      endMs,
      speaker: cueWords[0].speaker,
      text: cueWords
        .map((w) => w.text)
        .join(" ")
        .replace(/\s+([,.;?!])/g, "$1"),
    });
    cueWords = [];
  };
  for (const word of words) {
    const proposed = [...cueWords, word];
    const text = proposed.map((w) => w.text).join(" ");
    const speakerChange =
      cueWords.length > 0 && cueWords[0].speaker !== word.speaker;
    const tooLong = text.length > maxChars;
    const tooSlow =
      cueWords.length > 0 && word.endMs - cueWords[0].startMs > maxDurationMs;
    const punctuationBreak =
      cueWords.length > 0 &&
      /[.!?]$/.test(cueWords.at(-1)!.text) &&
      text.length > 36;
    if (speakerChange || tooLong || tooSlow || punctuationBreak) flush();
    cueWords.push(word);
  }
  flush();
  return cues;
}

export function renderSrt(cues: CaptionCue[]): string {
  return cues
    .map(
      (c) =>
        `${c.index}\n${formatSrtTime(c.startMs)} --> ${formatSrtTime(c.endMs)}\n${wrapTwoLines(`${c.speaker}: ${c.text}`)}\n`,
    )
    .join("\n");
}

export function renderVtt(cues: CaptionCue[]): string {
  return `WEBVTT\n\n${cues.map((c) => `${formatVttTime(c.startMs)} --> ${formatVttTime(c.endMs)}\n${wrapTwoLines(`${c.speaker}: ${c.text}`)}\n`).join("\n")}`;
}

export function renderTsv(turns: Turn[]): string {
  return [
    "start_ms\tend_ms\tspeaker\ttext",
    ...turns.map(
      (t) =>
        `${t.startMs}\t${t.endMs}\t${t.speaker}\t${t.text.replace(/\t/g, " ")}`,
    ),
  ].join("\n");
}

function joinText(left: string, right: string): string {
  return `${left} ${right}`.replace(/\s+([,.;?!])/g, "$1");
}

function wrapTwoLines(text: string): string {
  if (text.length <= 42) return text;
  const mid = Math.floor(text.length / 2);
  const breakAt =
    text.lastIndexOf(" ", mid) > 12
      ? text.lastIndexOf(" ", mid)
      : text.indexOf(" ", mid);
  if (breakAt < 0) return text;
  return `${text.slice(0, breakAt)}\n${text.slice(breakAt + 1)}`;
}

export function formatClock(ms: number): string {
  const s = Math.floor(ms / 1000);
  return `${Math.floor(s / 3600)
    .toString()
    .padStart(2, "0")}:${Math.floor((s % 3600) / 60)
    .toString()
    .padStart(2, "0")}:${(s % 60).toString().padStart(2, "0")}`;
}

function formatSrtTime(ms: number): string {
  return formatClock(ms) + `,${(ms % 1000).toString().padStart(3, "0")}`;
}
function formatVttTime(ms: number): string {
  return formatClock(ms) + `.${(ms % 1000).toString().padStart(3, "0")}`;
}
