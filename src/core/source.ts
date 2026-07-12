import { basename, join } from "node:path";
import { execa } from "execa";
import type { MediaFile, RigConfig, SourceRef } from "../schemas/types";
import { sourceFileId } from "./ids";

const MEDIA_RE = /\.(m4a|mp3|wav|aiff|flac|aac|mov|mp4)$/i;

export function parseSource(input: string): SourceRef {
  const ssh = input.match(/^ssh:\/\/([^/]+)(\/.*)$/);
  const path = ssh ? ssh[2] : input;
  const correctedDate = basename(path).startsWith("20236-06-23")
    ? "2026-06-23"
    : undefined;
  return ssh
    ? { uri: input, kind: "ssh", host: ssh[1], path, correctedDate }
    : { uri: input, kind: "local", path, correctedDate };
}

export function isExcluded(name: string, config: RigConfig): boolean {
  const lower = name.toLowerCase();
  return config.meetingShape.excludeGlobs.some((glob) => {
    const needle = glob.replace(/\*/g, "").toLowerCase();
    return needle.length > 0 && lower.includes(needle.replace(/\./g, ""));
  });
}

export function classifyFile(
  source: SourceRef,
  filePath: string,
  config: RigConfig,
): MediaFile {
  const base = basename(filePath);
  const known = config.meetingShape.knownSpeakerFiles[base];
  const diarize = config.meetingShape.diarizeFiles[base];
  const ignored =
    base.startsWith("._") || isExcluded(base, config) || !MEDIA_RE.test(base);
  return {
    sourceId: sourceFileId(source, filePath),
    uri: source.kind === "ssh" ? `ssh://${source.host}${filePath}` : filePath,
    path: filePath,
    basename: base,
    role: ignored
      ? "ignored"
      : known
        ? "known-speaker"
        : diarize
          ? "diarize"
          : "media",
    speaker: known,
    expectedSpeakers: diarize?.speakers,
  };
}

export async function discoverFiles(
  source: SourceRef,
  config: RigConfig,
): Promise<MediaFile[]> {
  const files =
    source.kind === "ssh"
      ? await listSsh(source)
      : await listLocal(source.path);
  return files
    .filter((f) => MEDIA_RE.test(f))
    .map((f) => classifyFile(source, f, config));
}

async function listLocal(path: string): Promise<string[]> {
  const proc = await execa("find", [path, "-maxdepth", "3", "-type", "f"]);
  return proc.stdout.split("\n").filter(Boolean).sort();
}

async function listSsh(source: SourceRef): Promise<string[]> {
  if (!source.host) throw new Error("ssh source missing host");
  const script = `find ${shellQuote(source.path)} -maxdepth 3 -type f`;
  const proc = await execa("ssh", [source.host, script]);
  return proc.stdout.split("\n").filter(Boolean).sort();
}

export async function enrichMetadata(
  source: SourceRef,
  media: MediaFile[],
  opts: { hash: boolean },
): Promise<MediaFile[]> {
  const out: MediaFile[] = [];
  for (const item of media) {
    if (item.role === "ignored") {
      out.push(item);
      continue;
    }
    const ffprobe = await probe(source, item.path).catch((error) => ({
      error: String(error),
    }));
    const sha256 = opts.hash
      ? await hashFile(source, item.path).catch(() => undefined)
      : undefined;
    out.push({ ...item, ffprobe, sha256 });
  }
  return out;
}

async function probe(source: SourceRef, file: string): Promise<unknown> {
  const args = [
    "-v",
    "error",
    "-show_format",
    "-show_streams",
    "-print_format",
    "json",
    file,
  ];
  if (source.kind === "ssh") {
    if (!source.host) throw new Error("ssh source missing host");
    const remote = await execa("ssh", [
      source.host,
      `ffprobe ${args.map(shellQuote).join(" ")}`,
    ]);
    return JSON.parse(remote.stdout);
  }
  const local = await execa("ffprobe", args);
  return JSON.parse(local.stdout);
}

async function hashFile(source: SourceRef, file: string): Promise<string> {
  if (source.kind === "ssh") {
    if (!source.host) throw new Error("ssh source missing host");
    const remote = await execa("ssh", [
      source.host,
      `shasum -a 256 ${shellQuote(file)} | awk '{print $1}'`,
    ]);
    return remote.stdout.trim();
  }
  const local = await execa("shasum", ["-a", "256", file]);
  return local.stdout.split(/\s+/)[0];
}

export function artifactRoot(source: SourceRef, artifactId: string): string {
  return join(source.path, "derived", "transcripts", artifactId);
}

export function shellQuote(value: string): string {
  return `'${value.replace(/'/g, `'\\''`)}'`;
}
