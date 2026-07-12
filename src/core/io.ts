import { mkdir, readFile, rename, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { execa } from "execa";
import { shellQuote } from "./source";

export async function writeJsonAtomic(
  path: string,
  value: unknown,
): Promise<void> {
  await writeTextAtomic(path, `${JSON.stringify(value, null, 2)}\n`);
}

export async function writeTextAtomic(
  path: string,
  value: string,
): Promise<void> {
  await mkdir(dirname(path), { recursive: true });
  const tmp = `${path}.${process.pid}.${Date.now()}.tmp`;
  await writeFile(tmp, value);
  await rename(tmp, path);
}

export async function writeJsonl(path: string, rows: unknown[]): Promise<void> {
  await writeTextAtomic(
    path,
    rows.map((row) => JSON.stringify(row)).join("\n") +
      (rows.length ? "\n" : ""),
  );
}

export async function readJson<T>(path: string): Promise<T> {
  return JSON.parse(await readFile(path, "utf8")) as T;
}

export async function readJsonl<T>(path: string): Promise<T[]> {
  const text = await readFile(path, "utf8");
  return text.trim()
    ? text
        .trim()
        .split("\n")
        .map((line) => JSON.parse(line) as T)
    : [];
}

export async function publishDirectorySsh(
  localDir: string,
  host: string,
  remoteDir: string,
): Promise<void> {
  const parent = remoteDir.split("/").slice(0, -1).join("/") || "/";
  const tmp = `${remoteDir}.tmp-${Date.now()}`;
  await execa("ssh", [
    host,
    `mkdir -p ${shellQuote(parent)} && rm -rf ${shellQuote(tmp)} && mkdir -p ${shellQuote(tmp)}`,
  ]);
  await execa("rsync", ["-a", `${localDir}/`, `${host}:${tmp}/`]);
  await execa("ssh", [
    host,
    `rm -rf ${shellQuote(remoteDir)} && mv ${shellQuote(tmp)} ${shellQuote(remoteDir)}`,
  ]);
}

export async function publishDirectoryLocal(
  localDir: string,
  destinationDir: string,
): Promise<void> {
  const parent = dirname(destinationDir);
  const tmp = `${destinationDir}.tmp-${Date.now()}`;
  const previous = `${destinationDir}.previous-${Date.now()}`;
  await mkdir(parent, { recursive: true });
  await rm(tmp, { recursive: true, force: true });
  await execa("rsync", ["-a", `${localDir}/`, `${tmp}/`]);
  try {
    await rename(destinationDir, previous);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
  }
  await rename(tmp, destinationDir);
  await rm(previous, { recursive: true, force: true });
}

export function localWorkRoot(artifactId: string): string {
  return join(process.cwd(), ".transcript-rig-work", artifactId);
}
