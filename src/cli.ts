#!/usr/bin/env bun
import { Command } from "commander";
import { doctor } from "./commands/doctor";
import { indexArtifact } from "./commands/index";
import { plan } from "./commands/plan";
import { renderArtifact } from "./commands/render";
import { runPipeline } from "./commands/run";
import { status } from "./commands/status";

const program = new Command();
program
  .name("transcript-rig")
  .description("Durable local/NAS transcription CLI for Apple Silicon")
  .version("0.1.0");

program
  .command("doctor")
  .description("Read-only environment check")
  .action(async () => {
    const result = await doctor();
    for (const line of result.lines) console.log(line);
    if (!result.ok) process.exitCode = 1;
  });

program
  .command("plan <source>")
  .description(
    "Read-only discovery plan for local folder or ssh://host/absolute/path",
  )
  .action(async (source: string) => {
    console.log(JSON.stringify(await plan(source), null, 2));
  });

program
  .command("run <source>")
  .description(
    "Run full local pipeline. Does not publish or index unless explicitly requested.",
  )
  .option("--publish", "publish atomically to source derived/transcripts")
  .option(
    "--index",
    "build Typesense docs and import when env vars are present",
  )
  .option(
    "--until <stage>",
    "stop after staged|transcribed|diarized|merged|exported",
  )
  .option(
    "--no-inference",
    "fail fast if a track would require launching mlx_whisper or diarize.py",
  )
  .action(
    async (
      source: string,
      opts: {
        publish?: boolean;
        index?: boolean;
        until?: string;
        inference?: boolean;
      },
    ) => {
      console.log(
        JSON.stringify(
          await runPipeline(source, {
            publish: Boolean(opts.publish),
            index: Boolean(opts.index),
            until: opts.until,
            noInference: opts.inference === false,
          }),
          null,
          2,
        ),
      );
    },
  );

program
  .command("resume <job-or-source>")
  .description(
    "Resume from a source. Existing local claim-checks are reused when present.",
  )
  .option("--publish", "publish atomically to source derived/transcripts")
  .option(
    "--index",
    "build Typesense docs and import when env vars are present",
  )
  .option(
    "--until <stage>",
    "stop after staged|transcribed|diarized|merged|exported",
  )
  .option(
    "--no-inference",
    "fail fast if a track would require launching mlx_whisper or diarize.py",
  )
  .action(
    async (
      target: string,
      opts: {
        publish?: boolean;
        index?: boolean;
        until?: string;
        inference?: boolean;
      },
    ) => {
      console.log(
        JSON.stringify(
          await runPipeline(target, {
            publish: Boolean(opts.publish),
            index: Boolean(opts.index),
            until: opts.until,
            noInference: opts.inference === false,
          }),
          null,
          2,
        ),
      );
    },
  );

program
  .command("render <artifact>")
  .description(
    "Rerender editorial/caption outputs from canonical JSONL, optionally applying a speaker map",
  )
  .option("--speaker-map <path>", "transcript-rig.speaker-map.v1 JSON override")
  .action(async (artifact: string, opts: { speakerMap?: string }) => {
    console.log(
      JSON.stringify(
        {
          written: await renderArtifact(artifact, {
            speakerMap: opts.speakerMap,
          }),
        },
        null,
        2,
      ),
    );
  });

program
  .command("index <artifact>")
  .description(
    "Build Typesense documents and import only when TYPESENSE_URL/API_KEY are set",
  )
  .action(async (artifact: string) => {
    console.log(JSON.stringify(await indexArtifact(artifact), null, 2));
  });

program
  .command("status <job-or-source>")
  .description("Show persisted job state")
  .action(async (target: string) => {
    console.log(JSON.stringify(await status(target), null, 2));
  });

await program.parseAsync();
