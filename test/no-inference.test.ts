import { mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "bun:test";
import {
  hasValidAsrOutput,
  planAsrAction,
  planDiarizeAction,
} from "../src/commands/run";

async function withTempDir<T>(fn: (dir: string) => Promise<T>): Promise<T> {
  const dir = mkdtempSync(join(tmpdir(), "transcript-rig-no-inference-"));
  try {
    return await fn(dir);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

describe("hasValidAsrOutput", () => {
  test("false for missing file", async () => {
    await withTempDir(async (dir) => {
      expect(await hasValidAsrOutput(join(dir, "asr.json"))).toBe(false);
    });
  });

  test("false for invalid JSON", async () => {
    await withTempDir(async (dir) => {
      const path = join(dir, "asr.json");
      writeFileSync(path, "{not json");
      expect(await hasValidAsrOutput(path)).toBe(false);
    });
  });

  test("false for empty segments array", async () => {
    await withTempDir(async (dir) => {
      const path = join(dir, "asr.json");
      writeFileSync(path, JSON.stringify({ segments: [] }));
      expect(await hasValidAsrOutput(path)).toBe(false);
    });
  });

  test("true for a real-shaped segments array", async () => {
    await withTempDir(async (dir) => {
      const path = join(dir, "asr.json");
      writeFileSync(
        path,
        JSON.stringify({ segments: [{ text: "hi", words: [] }] }),
      );
      expect(await hasValidAsrOutput(path)).toBe(true);
    });
  });
});

describe("planAsrAction", () => {
  test("skips when a valid asr.json already exists", () => {
    expect(planAsrAction(true, false)).toBe("skip");
    expect(planAsrAction(true, true)).toBe("skip");
  });

  test("runs when missing and inference is allowed", () => {
    expect(planAsrAction(false, false)).toBe("run");
  });

  test("throws when missing and --no-inference is set", () => {
    expect(planAsrAction(false, true)).toBe("throw");
  });
});

describe("planDiarizeAction", () => {
  test("skips when output already exists", () => {
    expect(planDiarizeAction(true, false)).toBe("skip");
    expect(planDiarizeAction(true, true)).toBe("skip");
  });

  test("runs when missing and inference is allowed", () => {
    expect(planDiarizeAction(false, false)).toBe("run");
  });

  test("throws when missing and --no-inference is set", () => {
    expect(planDiarizeAction(false, true)).toBe("throw");
  });
});
