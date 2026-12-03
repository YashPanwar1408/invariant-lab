#!/usr/bin/env node
import pg from "pg";
import { startStudio } from "./studio.js";
import { captureView, recordView, viewSchema } from "./postgres-view.js";
import {
  applicationEvidenceSchema,
  recordingMetadataSchema,
  persistEvidence,
} from "./record.js";
import { parseArgs } from "node:util";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { resolve, join } from "node:path";
import { openDatabase } from "./database.js";
import { load, save, InputError } from "./io.js";
import {
  scenarioSchema,
  evidenceSchema,
  evaluate,
  verdict,
  variants,
} from "./model.js";
import type { Outcome, Finding, Variant } from "./model.js";
import { artifactSchema, run, results, equivalent } from "./run.js";
import { suiteSchema, quality } from "./quality.js";
import { findingsXml } from "./reports.js";
import { catalog, readRun, requireRun } from "./evidence-store.js";
import { reduceFailure } from "./reducer.js";
import { exportRegression, publishBundle } from "./regression.js";
import { projectQualitySchema, assessQualitySuite } from "./project-quality.js";
import {
  benchSchema,
  runBenchmark,
  benchmarkSummary,
  saveBenchmark,
} from "./bench.js";
import { serveEvidenceMcp } from "./mcp.js";
import { isAbsolute } from "node:path";
import { renderSavedReport } from "./saved-report.js";

const sample = (file: string) =>
  fileURLToPath(new URL("../examples/" + file, import.meta.url));
const code = (s: Outcome) => ({ PASS: 0, FAIL: 1, INCONCLUSIVE: 4 })[s];
const help = `InvariantLab 0.3.0-alpha.2   ·   local backend reliability tests

  invariantlab studio [run-directory]         Browse and compare saved runs
  invariantlab demo                           Run both reporting defects, replay and verify the fix
  invariantlab doctor                         Check Node and connect to the selected demo database
  invariantlab init [file]                    Create an editable inventory scenario
  invariantlab validate <scenario>            Check YAML and operation constraints
  invariantlab test <scenario>                Execute the local Express/PostgreSQL fixture
  invariantlab replay <run.json>              Rerun recorded transaction order in a fresh fixture
  invariantlab snapshot <view.yaml> <file>    Capture named PostgreSQL metrics and check rules
  invariantlab snapshot <view.yaml> --project ID --scenario ID   Record a named PostgreSQL view
  invariantlab assess <observations.json>     Evaluate observations from your own test suite
  invariantlab record <evidence.json>         Save a named application-evidence run
  invariantlab quality [scenario] [cases]     Measure which invalid observations the rules catch
  invariantlab quality-suite <suite> [runs]    Evaluate a project-owned quality suite
  invariantlab reduce <run-id|run.json>        Minimize one saved failed assertion
  invariantlab regression <run-id|run.json>    Export historical fixture and fresh-state test
  invariantlab benchmark [manifest.json]      Execute InvariantBench and save JSON + summary
  invariantlab mcp --root <absolute-directory> Serve read-only saved evidence over stdio
  invariantlab report <run.json>              Render or print a saved result offline

  --out <directory>        Destination parent (runs, reductions, regressions or benchmarks)
  --project <id>           Application project (record or snapshot)
  --scenario <id>          Stable application scenario (record or snapshot)
  --build <label>          Optional build/commit label (record or snapshot)
  --variant <name>         Test fixture: reference, all-receipts, stale-report
  --rule <id>              Rule ID for assess, reduce or regression
  --point <id>             Named failure observation for reduce/regression
  --occurrence <number>    Repeated observation identity (default 1)
  --provider <name>        Regression provider: starter or content
  --root <directory>       Explicit run history root (required for MCP)
  --quality <file>         Project quality suite loaded by Studio
  --repetitions <n>        Benchmark repetitions (1 to 5)
  --check                  report: return 1 on FAIL or 4 on INCONCLUSIVE (default rendering exits 0)
  --format <name>          report: text/html/junit/json; assess: text/junit/json; quality-suite: text/json
  --samples                Browse bundled examples in Studio
  --export <file.html>     Write a portable Studio snapshot to a new file
  --port <number>          Choose the local Studio port (default: automatically assigned)
  --help                   Show commands

  Exit 0 success, 1 rule or quality failure, 2 input, 3 execution, 4 inconclusive/divergent.`;
function printFindings(
  status: Outcome,
  findings: (Finding & { point?: string | null; occurrence?: number | null })[],
) {
  console.log(status);
  for (const f of findings)
    console.log(
      "  " +
        f.status.padEnd(12) +
        f.id +
        "  [" +
        f.phase +
        " #" +
        (f.observation ?? "—") +
        "]" +
        (f.point ? " " + f.point + " / " + f.occurrence : "") +
        "  " +
        f.expression +
        "   actual=" +
        (f.actual ?? "—") +
        " expected=" +
        (f.expected ?? "—") +
        (f.status === "INCONCLUSIVE" ? "  " + f.detail : ""),
    );
}
async function main() {
  let args;
  try {
    args = parseArgs({
      allowPositionals: true,
      options: {
        out: { type: "string" },
        project: { type: "string" },
        scenario: { type: "string" },
        build: { type: "string" },
        variant: { type: "string" },
        format: { type: "string" },
        samples: { type: "boolean" },
        export: { type: "string" },
        port: { type: "string" },
        rule: { type: "string" },
        point: { type: "string" },
        occurrence: { type: "string" },
        provider: { type: "string" },
        root: { type: "string" },
        quality: { type: "string" },
        repetitions: { type: "string" },
        help: { type: "boolean", short: "h" },
        check: { type: "boolean" },
      },
    });
  } catch (err) {
    throw new InputError(String(err));
  }
  const [command, ...files] = args.positionals;
  const { values } = args;
  if (values.help || !command) {
    console.log(help);
    return 0;
  }
  const ranges: Record<string, [number, number]> = {
    studio: [0, 1],
    doctor: [0, 0],
    snapshot: [1, 2],
    record: [1, 1],
    init: [0, 1],
    validate: [1, 1],
    test: [1, 1],
    demo: [0, 0],
    replay: [1, 1],
    quality: [0, 2],
    report: [1, 1],
    assess: [1, 1],
    "quality-suite": [1, 2],
    reduce: [1, 1],
    regression: [1, 1],
    benchmark: [0, 1],
    mcp: [0, 0],
  };
  const range = Object.hasOwn(ranges, command) ? ranges[command] : undefined;
  if (!range || files.length < range[0] || files.length > range[1])
    throw new InputError("Invalid command or file arguments. See --help.");
  if (
    (values.check !== undefined && command !== "report") ||
    ((values.samples ||
      values.export !== undefined ||
      values.port !== undefined) &&
      command !== "studio") ||
    (values.rule && !["assess", "reduce", "regression"].includes(command)) ||
    ((values.point || values.occurrence) &&
      !["reduce", "regression"].includes(command)) ||
    (values.provider && command !== "regression") ||
    (values.root &&
      !["mcp", "reduce", "regression", "quality-suite"].includes(command)) ||
    (values.quality && command !== "studio") ||
    (values.repetitions && command !== "benchmark") ||
    (values.variant && command !== "test") ||
    (values.format &&
      !["report", "assess", "quality-suite"].includes(command)) ||
    (values.out &&
      ![
        "test",
        "demo",
        "replay",
        "record",
        "snapshot",
        "reduce",
        "regression",
        "benchmark",
      ].includes(command)) ||
    ([values.project, values.scenario, values.build].some(
      (v) => v !== undefined,
    ) &&
      !["record", "snapshot"].includes(command))
  )
    throw new InputError("Option does not apply to this command");
  const out = values.out ?? ".invariantlab/runs";
  if (command === "doctor") {
    const [major, minor] = process.versions.node.split(".").map(Number);
    if (major! < 22 || (major === 22 && minor! < 13)) { console.error("Install Node 22.13 or newer and retry."); return 3; }
    console.log("Node", process.version, "compatible. Studio and application recording need no PostgreSQL.");
    const external = Boolean(process.env.INVARIANTLAB_DEMO_DB);
    console.log("Checking", external ? "configured external database" : "embedded PostgreSQL");
    try {
      const db = await openDatabase();
      try { console.log("Connected to PostgreSQL", db.version); } finally { await db.close(); }
      return 0;
    } catch (error) {
      console.error(external ? "Check INVARIANTLAB_DEMO_DB: use the running localhost invariantlab_demo database and verify its port and credentials." :
        "Embedded database unavailable: " + String(error) + ". Install optional packages with npm ci --include=optional, allow install scripts, and use a regular account with writable temporary storage.");
      return 3;
    }
  }
  if (command === "mcp") {
    if (!values.root || !isAbsolute(values.root))
      throw new InputError(
        "MCP requires --root with an absolute existing directory",
      );
    await serveEvidenceMcp(values.root);
    return 0;
  }
  if (command === "quality-suite") {
    const root = values.root ?? files[1] ?? ".invariantlab/runs";
    const report = assessQualitySuite(
      await load(files[0]!, projectQualitySchema),
      (await catalog(resolve(root), "Quality runs", true)).runs,
    );
    if (values.format === "json") console.log(JSON.stringify(report, null, 2));
    else if (values.format === undefined || values.format === "text") {
      console.log(
        report.name + " · " + report.project + " / " + report.scenario,
      );
      console.table(
        report.cases.map((c) =>
          Object.fromEntries([
            ["case", c.name],
            ["kind", c.kind],
            ["source", c.origin],
            ...c.checks.map((f) => [f.id, f.status]),
          ]),
        ),
      );
      console.log(
        `${report.detected}/${report.total} invalid caught; ${report.missed.length} missed; ${report.falseAlarms.length} false alarms; ${report.inconclusiveCases.length} inconclusive cases`,
      );
      console.log(
        "Rules never detecting a supplied invalid case:",
        report.neverDetects.join(", ") || "none",
      );
    } else throw new InputError("Quality-suite format must be text or json");
    return report.success ? 0 : report.inconclusiveCases.length ? 4 : 1;
  }
  if (command === "reduce" || command === "regression") {
    if (
      !values.rule ||
      !values.point ||
      (values.occurrence && !/^\d+$/.test(values.occurrence))
    )
      throw new InputError("Select --rule, --point and optional --occurrence");
    const occurrence = Number(values.occurrence ?? "1");
    if (!Number.isInteger(occurrence) || occurrence < 1 || occurrence > 1000000)
      throw new InputError("Occurrence must be 1 to 1000000");
    const run = files[0]!.endsWith(".json")
      ? await readRun(files[0]!)
      : requireRun(
          (
            await catalog(
              resolve(values.root ?? ".invariantlab/runs"),
              "Saved runs",
            )
          ).runs,
          files[0]!,
        );
    let reduced;
    try {
      reduced = reduceFailure(run, {
        rule: values.rule,
        point: values.point,
        occurrence,
      });
    } catch {
      throw new InputError(
        "Select a failed rule and named observation present in this run",
      );
    }
    if (command === "reduce") {
      const directory = await publishBundle(
        values.out ?? ".invariantlab/reductions",
        { "minimal.json": JSON.stringify(reduced, null, 2) + "\n" },
      );
      console.log(reduced.explanation);
      console.log(
        `Original ${reduced.originalSize.bytes} bytes; reduced ${reduced.reducedSize.bytes} bytes; ${reduced.evaluations} evaluations`,
      );
      console.log("Minimal evidence", join(directory, "minimal.json"));
    } else {
      const provider = values.provider ?? "starter";
      if (provider !== "starter" && provider !== "content")
        throw new InputError("Provider must be starter or content");
      let directory;
      try {
        directory = await exportRegression(
          reduced,
          values.out ?? ".invariantlab/regressions",
          provider,
        );
      } catch (error) {
        if (
          error instanceof Error &&
          error.message.includes("requires content-api")
        )
          throw new InputError(error.message);
        throw error;
      }
      console.log("Regression bundle", directory);
    }
    return 0;
  }
  if (command === "benchmark") {
    if (values.repetitions && !/^[1-5]$/.test(values.repetitions))
      throw new InputError("Repetitions must be 1 to 5");
    const manifest = await load(
      files[0] ?? sample("invariantbench.v1.json"),
      benchSchema,
    );
    const result = await runBenchmark(
      manifest,
      Number(values.repetitions ?? "1"),
    );
    const directory = await saveBenchmark(
      result,
      values.out ?? ".invariantlab/benchmarks",
    );
    console.log(benchmarkSummary(result));
    console.log("Benchmark artifacts", directory);
    return result.totals.targetMatches === result.totals.executions &&
      result.totals.replayMatches === result.totals.replayEligible
      ? 0
      : 1;
  }
  const recording =
    command === "record" || (command === "snapshot" && files.length === 1);
  let metadata;
  if (recording) {
    const parsed = recordingMetadataSchema.safeParse({
      project: values.project,
      scenario: values.scenario,
      build: values.build,
    });
    if (!parsed.success)
      throw new InputError(
        "Recording requires valid --project and --scenario identifiers, and an optional --build label",
      );
    metadata = parsed.data;
  } else if (
    command === "snapshot" &&
    [values.project, values.scenario, values.build, values.out].some(
      (v) => v !== undefined,
    )
  ) {
    throw new InputError(
      "For a named snapshot, omit the output filename and use --project, --scenario and optional --out",
    );
  }
  if (command === "record") {
    const result = await persistEvidence(
      await load(files[0]!, applicationEvidenceSchema),
      { ...metadata!, out },
      "file",
    );
    printFindings(result.status, result.findings);
    console.log("Artifacts", result.directory);
    return code(result.status);
  }
  if (command === "studio") {
    const port = values.port === undefined ? undefined : Number(values.port);
    if (
      port !== undefined &&
      (!/^\d+$/.test(values.port!) ||
        !Number.isInteger(port) ||
        port < 0 ||
        port > 65535)
    )
      throw new InputError("Port must be between 0 and 65535");
    if (
      (values.samples && files.length) ||
      (values.export !== undefined &&
        (values.port !== undefined || !values.export.trim()))
    )
      throw new InputError(
        "Choose one run source and either a server port or an export file",
      );
    await startStudio({
      root: files[0],
      samples: values.samples,
      port,
      output: values.export,
      quality: values.quality,
    });
    return 0;
  }
  if (command === "init") {
    const path = resolve(files[0] ?? "invariantlab.yaml");
    await writeFile(path, await readFile(sample("inventory.yaml")), {
      flag: "wx",
    });
    console.log(path);
    return 0;
  }
  if (command === "snapshot") {
    const config = await load(files[0]!, viewSchema);
    const url = process.env.INVARIANTLAB_OBSERVE_DB;
    if (!url)
      throw new InputError("Set INVARIANTLAB_OBSERVE_DB to your test database");
    const pool = new pg.Pool({
      connectionString: url,
      max: 1,
      connectionTimeoutMillis: 5000,
    });
    try {
      if (recording) {
        const result = await recordView(pool, config, { ...metadata!, out });
        printFindings(result.status, result.findings);
        console.log("Artifacts", result.directory);
        return code(result.status);
      }
      const evidence = await captureView(pool, config);
      await writeFile(files[1]!, JSON.stringify(evidence, null, 2) + "\n", {
        flag: "wx",
        mode: 0o600,
      });
      const f = evaluate(config.rules, evidence.observations),
        s = verdict(f);
      printFindings(s, f);
      return code(s);
    } catch {
      // Driver errors may echo a URL, password, role or server-provided text.
      throw new Error(
        "PostgreSQL snapshot failed. Check connection, SELECT permission, one summary row, safe integer columns and output access.",
      );
    } finally {
      await pool.end();
    }
  }
  if (command === "assess") {
    const input = await load(files[0]!, evidenceSchema);
    const rules = values.rule
      ? input.rules.filter((r) => r.id === values.rule)
      : input.rules;
    if (!rules.length) throw new InputError("Unknown rule " + values.rule);
    const f = evaluate(rules, input.observations),
      s = verdict(f);
    switch (values.format ?? "text") {
      case "text":
        printFindings(s, f);
        break;
      case "json":
        console.log(JSON.stringify({ status: s, findings: f }, null, 2));
        break;
      case "junit":
        console.log(findingsXml("Observed business rules", rules, f));
        break;
      default:
        throw new InputError(
          "Supported assess formats are text, json and junit",
        );
    }
    return code(s);
  }
  if (command === "report") {
    const format = values.format ?? "text";
    if (!["text", "json", "html", "junit"].includes(format)) throw new InputError("Unknown report format");
    const run = await readRun(files[0]!);
    console.log(renderSavedReport(run, format as "text" | "json" | "html" | "junit"));
    return values.check ? code(run.status) : 0;
  }
  if (command === "replay") {
    const a = await load(files[0]!, artifactSchema);
    const db = await openDatabase();
    try {
      const b = await run(
        db.pool,
        db.version,
        a.scenario,
        a.variant,
        a.schedule,
        a.id,
      );
      const match = equivalent(a, b);
      console.log(match ? "REPRODUCED" : "DIVERGED", results(b).status);
      console.log("Artifacts", await save(b, out));
      return match ? code(results(b).status) : 4;
    } finally {
      await db.close();
    }
  }
  const scenario = await load(
    files[0] ?? sample("inventory.yaml"),
    scenarioSchema,
  );
  if (command === "validate") {
    console.log("VALID", scenario.name);
    return 0;
  }
  if (command === "quality") {
    const report = quality(
      scenario.rules,
      await load(files[1] ?? sample("quality.yaml"), suiteSchema),
    );
    console.table(
      report.cases.map((c) =>
        Object.fromEntries([
          ["case", c.name],
          ["kind", c.kind],
          ...c.checks.map((f) => [f.id, f.status]),
        ]),
      ),
    );
    console.log(
      `${report.detected}/${report.total} invalid cases detected · ${report.validRules}/${scenario.rules.length} rules pass every valid case`,
    );
    return report.success ? 0 : 1;
  }
  const variant = values.variant ?? "reference";
  if (!variants.includes(variant as Variant))
    throw new InputError("Unknown fixture variant");
  const db = await openDatabase();
  try {
    if (command === "test") {
      const a = await run(db.pool, db.version, scenario, variant as Variant);
      const { status, findings } = results(a);
      printFindings(status, findings);
      console.log("Artifacts", await save(a, out));
      return code(status);
    }
    const first = await run(db.pool, db.version, scenario, "all-receipts");
    const replay = await run(
      db.pool,
      db.version,
      scenario,
      "all-receipts",
      first.schedule,
      first.id,
    );
    const stale = await run(
      db.pool,
      db.version,
      scenario,
      "stale-report",
      first.schedule,
    );
    const fixed = await run(
      db.pool,
      db.version,
      scenario,
      "reference",
      first.schedule,
    );
    for (const [label, a] of [
      ["Miscounted sales", first],
      ["Recorded-order replay", replay],
      ["Stale report", stale],
      ["Corrected report", fixed],
    ] as const) {
      const { status, findings } = results(a);
      console.log("\n" + label + " · " + a.variant);
      printFindings(status, findings);
      console.log("HTML", join(await save(a, out), "report.html"));
    }
    if (!equivalent(first, replay)) {
      console.log("DIVERGED");
      return 4;
    }
    const statuses = [first, replay, stale, fixed].map(
      (a) => results(a).status,
    );
    if (statuses.join(",") !== "FAIL,FAIL,FAIL,PASS") {
      console.log("Unexpected demo result");
      return 1;
    }
    console.log(
      "\nDemo passed. The recorded failure was reproduced and the corrected fixture passed.",
    );
    return 0;
  } finally {
    await db.close();
  }
}
try {
  process.exitCode = await main();
} catch (err) {
  console.error(
    err instanceof InputError ? "Input error" : "Execution error",
    err instanceof Error ? err.message : String(err),
  );
  process.exitCode = err instanceof InputError ? 2 : 3;
}
