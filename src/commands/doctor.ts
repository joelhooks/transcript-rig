import { execa } from "execa";

export async function doctor(): Promise<{ ok: boolean; lines: string[] }> {
  const checks = await Promise.all([
    check("bun", ["--version"]),
    check("uv", ["--version"]),
    check("ffprobe", ["-version"]),
    check("ssh", ["-V"]),
    check("rsync", ["--version"]),
    check("mlx_whisper", ["--help"]),
    checkPythonImport("pyannote.audio"),
    checkPythonImport("whisperx"),
    checkMpsAvailable(),
  ]);
  const lines = checks.map(
    (c) => `${c.ok ? "ok" : "warn"} ${c.name}: ${c.summary}`,
  );
  const hardOk = checks
    .filter((c) =>
      ["bun", "uv", "ffprobe", "ssh", "rsync", "mlx_whisper"].includes(c.name),
    )
    .every((c) => c.ok);
  lines.push(
    "note alignment: v1 defaults to alignment.mode=disabled; native Whisper word timestamps are not claimed as forced alignment.",
  );
  lines.push(
    "note pyannote: hydration/runtime requires HF_TOKEN or HUGGING_FACE_HUB_TOKEN and gated model access.",
  );
  return { ok: hardOk, lines };
}

async function check(
  name: string,
  args: string[],
): Promise<{ name: string; ok: boolean; summary: string }> {
  try {
    const r = await execa(name, args, { timeout: 10000, reject: false });
    const first =
      (r.stdout || r.stderr).split("\n")[0]?.slice(0, 140) ||
      `exit ${r.exitCode}`;
    return { name, ok: r.exitCode === 0 || name === "ssh", summary: first };
  } catch (error) {
    return { name, ok: false, summary: String(error).split("\n")[0] };
  }
}

async function checkPythonImport(
  module: string,
): Promise<{ name: string; ok: boolean; summary: string }> {
  const name = module;
  try {
    const r = await execa(
      "uv",
      ["run", "python", "-c", `import ${module}; print('import ok')`],
      { cwd: process.cwd(), timeout: 30000, reject: false },
    );
    return {
      name,
      ok: r.exitCode === 0,
      summary:
        r.exitCode === 0
          ? "import ok"
          : ((r.stderr || r.stdout).split("\n").at(-2) ?? `exit ${r.exitCode}`),
    };
  } catch (error) {
    return { name, ok: false, summary: String(error).split("\n")[0] };
  }
}

async function checkMpsAvailable(): Promise<{
  name: string;
  ok: boolean;
  summary: string;
}> {
  try {
    const r = await execa(
      "uv",
      [
        "run",
        "python",
        "-c",
        "import torch; print('available' if torch.backends.mps.is_available() else 'unavailable')",
      ],
      { timeout: 30000, reject: false },
    );
    const available = r.stdout.trim() === "available";
    return {
      name: "torch-mps",
      ok: available,
      summary: available
        ? "MPS available; diarization runs on GPU (TRANSCRIPT_RIG_DIARIZE_DEVICE=cpu to opt out)"
        : "MPS unavailable; diarization falls back to CPU (slow: ~2x realtime)",
    };
  } catch (error) {
    return {
      name: "torch-mps",
      ok: false,
      summary: `check failed: ${String(error).slice(0, 100)}`,
    };
  }
}
