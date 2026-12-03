import assert from "node:assert/strict";
import { parseArgs } from "node:util";
import {
  recordEvidence,
  assessQualitySuite,
  projectRun,
  reduceFailure,
  exportRegression,
} from "invariantlab-local";
import { collectContentEvidence } from "./provider.mjs";
import { mkdir, writeFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { dirname, join, resolve } from "node:path";
import { spawnSync } from "node:child_process";

const { values } = parseArgs({ options: { out: { type: "string" } } });
const saved = {};
for (const variant of ["incorrect", "corrected"]) {
  const result = await recordEvidence(await collectContentEvidence(variant), {
    project: "content-api",
    scenario: "transcript-import",
    build: "local-" + variant,
    out: values.out,
  });
  assert.equal(result.status, variant === "incorrect" ? "FAIL" : "PASS");
  assert.ok(
    result.findings
      .filter((f) => f.id === "content.nonnegative")
      .every((f) => f.status === "PASS"),
  );
  if (variant === "incorrect") {
    const [failure] = result.findings.filter((f) => f.status === "FAIL");
    assert.equal(failure.id, "content.completed-once");
    assert.equal(failure.point, "after-retry");
    assert.equal(failure.actual, 3);
    assert.equal(failure.expected, 2);
  } else assert.ok(result.findings.every((f) => f.status === "PASS"));
  console.log(variant, result.status, result.directory);
  saved[variant] = result;
  for (const f of result.findings.filter((f) => f.status === "FAIL"))
    console.log(
      `${f.id} at ${f.point}: ${f.actualOperand}=${f.actual}, expected ${f.expectedOperand}=${f.expected}`,
    );
}
const qualityFolder = join(
  dirname(resolve(values.out ?? ".invariantlab/runs")),
  "quality-suites",
);
await mkdir(qualityFolder, { recursive: true });
const qualityFile = join(qualityFolder, randomUUID() + ".json");
const qualitySuite = {
  version: 1,
  kind: "quality-suite",
  name: "Content ingestion retry quality",
  project: "content-api",
  scenario: "transcript-import",
  rules: (await collectContentEvidence("corrected")).rules,
  cases: [
    {
      name: "Corrected worker summary",
      kind: "valid",
      source: { kind: "recorded-run", runId: saved.corrected.run.id },
    },
    {
      name: "Retry double-counted",
      kind: "invalid",
      source: { kind: "recorded-run", runId: saved.incorrect.run.id },
    },
    {
      name: "Missing completion measurement",
      kind: "invalid",
      source: {
        kind: "synthetic",
        description: "Deliberately incomplete assertion input",
        observations: [
          {
            point: "after-retry",
            occurrence: 1,
            phase: "after-batch",
            metrics: { uniqueLogicalImports: 2 },
          },
        ],
      },
    },
  ],
};
await writeFile(qualityFile, JSON.stringify(qualitySuite, null, 2) + "\n", {
  flag: "wx",
});
console.log("Quality suite", qualityFile);
const matrix = assessQualitySuite(qualitySuite, [
  projectRun(saved.incorrect.run),
  projectRun(saved.corrected.run),
]);
assert.deepEqual(matrix.caught, ["Retry double-counted"]);
assert.ok(matrix.neverDetects.includes("content.nonnegative"));
console.log(
  `Quality: ${matrix.detected}/${matrix.total} invalid cases caught; weak rule detected none; missing case ${matrix.inconclusiveCases.length} inconclusive.`,
);
const reduced = reduceFailure(projectRun(saved.incorrect.run), {
  rule: "content.completed-once",
  point: "after-retry",
  occurrence: 1,
});
assert.ok(reduced.reducedSize.bytes < reduced.originalSize.bytes);
const regression = await exportRegression(
  reduced,
  join(dirname(resolve(values.out ?? ".invariantlab/runs")), "regressions"),
  "content",
);
console.log(
  `Minimal failure: ${reduced.originalSize.bytes} → ${reduced.reducedSize.bytes} bytes, ${reduced.evaluations} evaluations`,
);
console.log("Regression bundle", regression);
const childEnv = { ...process.env };
delete childEnv.NODE_TEST_CONTEXT;
function freshTest(variant) {
  const test = spawnSync(
    process.execPath,
    ["--test", join(regression, "regression.test.mjs")],
    {
      env: { ...childEnv, INVARIANTLAB_CONTENT_VARIANT: variant },
      encoding: "utf8",
      timeout: 20000,
    },
  );
  if (test.error) throw test.error;
  return test.status;
}
assert.equal(freshTest("incorrect"), 1);
assert.equal(freshTest("corrected"), 0);
console.log("Fresh regression: faulty worker FAIL, corrected worker PASS.");
console.log(
  "Verified: weak rule misses retry double-counting; stronger rule catches it; corrected summary passes.",
);
