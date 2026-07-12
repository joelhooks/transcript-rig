import { join } from "node:path";
import { artifactId } from "../core/ids";
import { localWorkRoot, readJson } from "../core/io";
import { parseSource } from "../core/source";
import { defaultConfig, type JobState } from "../schemas/types";

export async function status(target: string): Promise<JobState> {
  const statePath = target.endsWith("state.v1.json")
    ? target
    : join(
        localWorkRoot(artifactId(parseSource(target), defaultConfig)),
        "state.v1.json",
      );
  return readJson<JobState>(statePath);
}
