import { mkdir, rename, writeFile } from "node:fs/promises";
import { dirname } from "node:path";
import { createMachine } from "xstate";
import type { JobState, Stage } from "../schemas/types";
import { JobStateSchema } from "../schemas/types";

export const lifecycleOrder: Stage[] = [
  "discovered",
  "staged",
  "transcribed",
  "diarized",
  "merged",
  "exported",
  "indexed",
  "complete",
];

export const transcriptMachine = createMachine({
  id: "transcriptJob",
  initial: "discovered",
  states: {
    discovered: {
      on: { STAGE: "staged", FAIL: "failed", CANCEL: "cancelled" },
    },
    staged: {
      on: { TRANSCRIBE: "transcribed", FAIL: "failed", CANCEL: "cancelled" },
    },
    transcribed: {
      on: { DIARIZE: "diarized", FAIL: "failed", CANCEL: "cancelled" },
    },
    diarized: { on: { MERGE: "merged", FAIL: "failed", CANCEL: "cancelled" } },
    merged: { on: { EXPORT: "exported", FAIL: "failed", CANCEL: "cancelled" } },
    exported: {
      on: {
        INDEX: "indexed",
        COMPLETE: "complete",
        FAIL: "failed",
        CANCEL: "cancelled",
      },
    },
    indexed: {
      on: { COMPLETE: "complete", FAIL: "failed", CANCEL: "cancelled" },
    },
    complete: { type: "final" },
    failed: { on: { RESUME: "discovered" } },
    cancelled: { on: { RESUME: "discovered" } },
  },
});

export function nextStage(
  stage: Stage,
  shouldIndex: boolean,
): Stage | undefined {
  if (stage === "failed" || stage === "cancelled" || stage === "complete")
    return undefined;
  if (stage === "exported" && !shouldIndex) return "complete";
  const i = lifecycleOrder.indexOf(stage);
  return lifecycleOrder[i + 1];
}

export function assertResumeTransition(
  from: Stage,
  to: Stage,
  shouldIndex = false,
): void {
  const expected = nextStage(from, shouldIndex);
  if (expected !== to)
    throw new Error(
      `invalid transition ${from} -> ${to}; expected ${expected ?? "none"}`,
    );
}

export async function persistStateAtomic(
  path: string,
  state: JobState,
): Promise<void> {
  const parsed = JobStateSchema.parse(state);
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, `${JSON.stringify(parsed, null, 2)}\n`);
  await rename(tmp, path);
}

export function advanceState(
  state: JobState,
  stage: Stage,
  note?: string,
): JobState {
  assertResumeTransition(state.stage, stage, state.index);
  return {
    ...state,
    stage,
    updatedAt: new Date().toISOString(),
    history: [...state.history, { stage, at: new Date().toISOString(), note }],
  };
}
