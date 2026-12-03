import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  writeFile,
  rm,
  readdir,
  symlink,
} from "node:fs/promises";
import { join, resolve } from "node:path";
import { tmpdir } from "node:os";
import { spawnSync } from "node:child_process";
import { Client } from "@modelcontextprotocol/client";
import { StdioClientTransport } from "@modelcontextprotocol/client/stdio";
import {
  recordEvidence,
  assessQualitySuite,
  reduceFailure,
  verifyFailureEvidence,
  evaluateRegression,
} from "../dist/index.js";
import { projectRun, catalog } from "../dist/evidence-store.js";
import { compareEvidence } from "../dist/comparison.js";
import { exportRegression } from "../dist/regression.js";
import { benchSchema, runBenchmark, benchmarkSummary } from "../dist/bench.js";
import { collectContentEvidence } from "../examples/content-ingestion/provider.mjs";

const repo = resolve(".");
const runCli = (...args) =>
  spawnSync(process.execPath, ["dist/cli.js", ...args], {
    cwd: repo,
    encoding: "utf8",
    timeout: 30000,
  });
async function temporary(t, root = tmpdir()) {
  const dir = await mkdtemp(join(root, "il-milestone-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}
async function contentRuns(out) {
  const faulty = await recordEvidence(
    await collectContentEvidence("incorrect"),
    { project: "content-api", scenario: "transcript-import", out },
  );
  const fixed = await recordEvidence(
    await collectContentEvidence("corrected"),
    { project: "content-api", scenario: "transcript-import", out },
  );
  return { faulty, fixed };
}
const suite = (faulty, fixed) => ({
  version: 1,
  kind: "quality-suite",
  name: "Retry quality",
  project: "content-api",
  scenario: "transcript-import",
  rules: faulty.run.rules,
  cases: [
    {
      name: "corrected",
      kind: "valid",
      source: { kind: "recorded-run", runId: fixed.run.id },
    },
    {
      name: "retry counted twice",
      kind: "invalid",
      source: { kind: "recorded-run", runId: faulty.run.id },
    },
    {
      name: "missing",
      kind: "invalid",
      source: {
        kind: "synthetic",
        description: "missing count",
        observations: [
          {
            point: "after-retry",
            occurrence: 1,
            phase: "after-batch",
            metrics: {},
          },
        ],
      },
    },
  ],
});

test("recorded quality matrix reports detection, weakness, provenance, missing operands and false alarms", async (t) => {
  const out = await temporary(t),
    { faulty, fixed } = await contentRuns(out);
  const input = suite(faulty, fixed);
  const report = assessQualitySuite(input, (await catalog(out, "test")).runs);
  assert.deepEqual(report.caught, ["retry counted twice"]);
  assert.deepEqual(report.missed, ["missing"]);
  assert.deepEqual(report.neverDetects, [
    "content.nonnegative",
    "content.transcripts",
  ]);
  assert.deepEqual(report.falseAlarms, []);
  assert.equal(report.cases[1].origin, "Recorded application measurements");
  const failingCell = report.cases[1].checks.find(
    (c) => c.id === "content.completed-once",
  );
  assert.equal(failingCell.status, "FAIL");
  assert.deepEqual(
    [
      failingCell.findings[1].point,
      failingCell.findings[1].actualOperand,
      failingCell.findings[1].actual,
      failingCell.findings[1].expectedOperand,
      failingCell.findings[1].expected,
    ],
    ["after-retry", "jobsCompleted", 3, "uniqueLogicalImports", 2],
  );
  const alarm = structuredClone(input);
  alarm.rules[0].right = 999;
  const alarms = assessQualitySuite(alarm, (await catalog(out, "test")).runs);
  assert.ok(
    alarms.falseAlarms.some(
      (x) => x.case === "corrected" && x.rule === "content.nonnegative",
    ),
  );
  const bad = structuredClone(input);
  bad.rules.push(bad.rules[0]);
  assert.throws(() => assessQualitySuite(bad, []));
  assert.throws(() => assessQualitySuite(input, []), /unavailable/);
  const other = structuredClone(input);
  other.project = "other";
  const available = (await catalog(out, "test")).runs;
  assert.throws(
    () => assessQualitySuite(other, available),
    /different project/,
  );
  const file = join(out, "suite.json");
  await writeFile(file, JSON.stringify(input));
  const cli = runCli("quality-suite", file, out);
  assert.equal(cli.status, 4, cli.stderr);
  assert.match(cli.stdout, /retry counted twice/);
  assert.match(cli.stdout, /Rules never detecting/);
});

test("bounded reducer preserves exact failure and identity; exported provider checks fresh worker state", async (t) => {
  const out = await temporary(t),
    { faulty, fixed } = await contentRuns(out);
  const run = projectRun(faulty.run),
    selected = {
      rule: "content.completed-once",
      point: "after-retry",
      occurrence: 1,
    };
  const minimal = reduceFailure(run, selected);
  assert.equal(minimal.evaluations, 4);
  assert.equal(minimal.mapping[0].originalIndex, 1);
  assert.equal(minimal.mapping[0].reducedIndex, 0);
  assert.equal(minimal.evidence.rules.length, 1);
  assert.equal(minimal.evidence.observations.length, 1);
  assert.deepEqual(
    Object.keys(minimal.evidence.observations[0].metrics).sort(),
    ["jobsCompleted", "uniqueLogicalImports"],
  );
  assert.ok(minimal.reducedSize.bytes < minimal.originalSize.bytes);
  assert.equal(verifyFailureEvidence(minimal).finding.status, "FAIL");
  const olderFixture = structuredClone(minimal);
  delete olderFixture.originalVerdict;
  assert.equal(verifyFailureEvidence(olderFixture).status, "FAIL");
  const altered = structuredClone(minimal);
  altered.evidence.observations[0].metrics.jobsCompleted = 2;
  assert.throws(() => verifyFailureEvidence(altered));
  assert.equal(
    evaluateRegression(
      minimal,
      (await collectContentEvidence("incorrect")).observations,
    ).status,
    "FAIL",
  );
  assert.equal(
    evaluateRegression(
      minimal,
      (await collectContentEvidence("corrected")).observations,
    ).status,
    "PASS",
  );
  assert.equal(evaluateRegression(minimal, []).status, "INCONCLUSIVE");
  assert.throws(() => reduceFailure(projectRun(fixed.run), selected), /failed/);
  assert.throws(
    () => reduceFailure(run, { ...selected, point: "unknown" }),
    /Unknown/,
  );
  const bundleRoot = await temporary(t, repo);
  const bundle = await exportRegression(minimal, bundleRoot, "content");
  const childEnv = { ...process.env };
  delete childEnv.NODE_TEST_CONTEXT;
  const historical = spawnSync(
    process.execPath,
    ["--test", join(bundle, "historical.test.mjs")],
    { cwd: repo, encoding: "utf8", env: childEnv },
  );
  assert.equal(historical.status, 0, historical.stdout + historical.stderr);
  const regression = (variant) =>
    spawnSync(
      process.execPath,
      ["--test", join(bundle, "regression.test.mjs")],
      {
        cwd: repo,
        encoding: "utf8",
        env: { ...childEnv, INVARIANTLAB_CONTENT_VARIANT: variant },
      },
    );
  const badRegression = regression("incorrect");
  assert.equal(
    badRegression.status,
    1,
    badRegression.stdout + badRegression.stderr,
  );
  const goodRegression = regression("corrected");
  assert.equal(
    goodRegression.status,
    0,
    goodRegression.stdout + goodRegression.stderr,
  );
  const starter = await exportRegression(minimal, bundleRoot, "starter");
  assert.equal(
    spawnSync(
      process.execPath,
      ["--test", join(starter, "regression.test.mjs")],
      { cwd: repo, encoding: "utf8", env: childEnv },
    ).status,
    1,
  );
  const reducedCli = runCli(
    "reduce",
    faulty.run.id,
    "--root",
    out,
    "--rule",
    selected.rule,
    "--point",
    selected.point,
    "--out",
    bundleRoot,
  );
  assert.equal(reducedCli.status, 0, reducedCli.stderr);
  assert.match(reducedCli.stdout, /Original .* reduced/);
  assert.equal(
    (await readFile(join(faulty.directory, "run.json"), "utf8")).includes(
      faulty.run.id,
    ),
    true,
  );
});

test("catalog, comparisons and offline bench handle malformed, empty, duplicate and incompatible evidence", async (t) => {
  const out = await temporary(t);
  assert.deepEqual((await catalog(out, "empty")).runs, []);
  const { faulty, fixed } = await contentRuns(out);
  await mkdir(join(out, "malformed"));
  await writeFile(join(out, "malformed", "run.json"), "{");
  await mkdir(join(out, "duplicate"));
  await writeFile(
    join(out, "duplicate", "run.json"),
    JSON.stringify(faulty.run),
  );
  const data = await catalog(out, "test");
  assert.equal(data.runs.length, 2);
  assert.ok(data.issues.some((x) => x.includes("duplicate")));
  assert.ok(data.issues.some((x) => x.includes("incompatible")));
  const external = await temporary(t);
  await mkdir(join(external, "outside"));
  await writeFile(join(external, "outside", "run.json"), JSON.stringify(fixed.run));
  try {
    await symlink(join(external, "outside"), join(out, "escaped"), "junction");
    const protectedCatalog = await catalog(out, "test");
    assert.equal(protectedCatalog.runs.length, 2);
    assert.ok(protectedCatalog.issues.some((x) => x.includes("escaped: linked run directories are not followed")));
  } catch (error) {
    if (!["EPERM", "EACCES"].includes(error.code)) throw error;
    t.diagnostic("Windows policy prevented creating a test junction; root escape check not exercised here");
  }
  assert.equal(
    compareEvidence(projectRun(faulty.run), projectRun(fixed.run)).reason,
    null,
  );
  assert.match(
    compareEvidence(projectRun(faulty.run), {
      ...projectRun(fixed.run),
      project: "elsewhere",
    }).reason,
    /Projects/,
  );
  const offline = {
    version: 1,
    name: "Offline missing only",
    cases: [
      {
        id: "missing-metric",
        source: "offline-assertion",
        expectation: "inconclusive",
        expected: "INCONCLUSIVE",
      },
    ],
  };
  benchSchema.parse(offline);
  const result = await runBenchmark(offline, 2);
  assert.deepEqual(
    [
      result.actualRepetitions,
      result.totals.executions,
      result.totals.inconclusive,
      result.totals.replayEligible,
    ],
    [2, 2, 2, 0],
  );
  assert.match(benchmarkSummary(result), /Replay matches 0\/0/);
  assert.throws(() =>
    benchSchema.parse({
      ...offline,
      cases: [offline.cases[0], offline.cases[0]],
    }),
  );
});

test("official MCP client handshakes with stdio server and retrieves bounded read-only evidence", async (t) => {
  const out = await temporary(t),
    { faulty, fixed } = await contentRuns(out);
  const client = new Client({ name: "milestone-test", version: "1.0.0" });
  const transport = new StdioClientTransport({
    command: process.execPath,
    args: [join(repo, "dist/cli.js"), "mcp", "--root", out],
    cwd: repo,
    stderr: "pipe",
  });
  let stderr = "";
  transport.stderr?.on("data", (x) => {
    stderr += x;
  });
  try {
    await client.connect(transport);
    const tools = (await client.listTools()).tools;
    assert.deepEqual(
      tools.map((t) => t.name),
      [
        "list_runs",
        "failed_rules",
        "explain_observation",
        "compare_runs",
        "minimal_failure",
      ],
    );
    assert.ok(tools.every((tool) => tool.annotations?.readOnlyHint));
    const call = async (name, args) =>
      JSON.parse(
        (await client.callTool({ name, arguments: args })).content[0].text,
      );
    const list = await call("list_runs", {});
    assert.equal(list.runs.length, 2);
    const failed = await call("failed_rules", { runId: faulty.run.id });
    assert.deepEqual(
      [
        failed.findings[0].id,
        failed.findings[0].actual,
        failed.findings[0].expected,
      ],
      ["content.completed-once", 3, 2],
    );
    const explained = await call("explain_observation", {
      runId: faulty.run.id,
      point: "after-retry",
      occurrence: 1,
    });
    assert.equal(explained.metrics.jobsCompleted, 3);
    const compared = await call("compare_runs", {
      beforeId: faulty.run.id,
      afterId: fixed.run.id,
    });
    assert.equal(compared.reason, null);
    const minimum = await call("minimal_failure", {
      runId: faulty.run.id,
      rule: "content.completed-once",
      point: "after-retry",
      occurrence: 1,
    });
    assert.equal(verifyFailureEvidence(minimum).finding.status, "FAIL");
    const rejected = await client.callTool({
      name: "explain_observation",
      arguments: { runId: "../escape", point: "after-retry", occurrence: 1 },
    });
    assert.equal(rejected.isError, true);
  } finally {
    await client.close();
  }
  assert.equal(stderr, "");
  const relativeRoot = runCli("mcp", "--root", "relative/path");
  assert.equal(relativeRoot.status, 2);
});
