import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { recordEvidence } from "../dist/index.js";
import { readRun } from "../dist/evidence-store.js";
import { renderSavedReport, savedReport } from "../dist/saved-report.js";

const rule = {
  id: "jobs.once",
  description: 'A <rule> & "quoted"',
  phase: "after-run",
  left: "completed",
  op: "eq",
  right: "imports",
};
const point = (occurrence, metrics) => ({
  point: "after-retry",
  occurrence,
  phase: "after-run",
  metrics,
  provenance: {
    kind: "integration-test",
    source: "test </script> & source",
    capturedAt: new Date().toISOString(),
  },
});
test("public demo builder isolates examples and resolves generated regression imports", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "il public page "));
  t.after(() => rm(root, { recursive: true, force: true }));
  const output = join(root, "demo.html");
  const built = spawnSync(
    process.execPath,
    ["scripts/build-static-demo.mjs", output],
    { encoding: "utf8", timeout: 60000 },
  );
  assert.equal(built.status, 0, built.stderr + built.stdout);
  const data = JSON.parse(
    /id="catalog"[^>]*>([\s\S]*?)<\/script>/.exec(
      await readFile(output, "utf8"),
    )[1],
  );
  assert.equal(data.runs.length, 2);
  assert.equal(data.live, false);
  assert.deepEqual(data.runs.map((r) => r.status).sort(), ["FAIL", "PASS"]);
  assert.match(data.label, /Public examples/);
});
test("both saved formats preserve identity and evidence across all renderers and CLI exits", async (t) => {
  const root = await mkdtemp(join(tmpdir(), "il reports "));
  t.after(() => rm(root, { recursive: true, force: true }));
  const cli = (...args) =>
    spawnSync(process.execPath, ["dist/cli.js", ...args], {
      encoding: "utf8",
      timeout: 15000,
    });
  for (const [observations, expected] of [
    [
      [
        point(1, { completed: 2, imports: 2 }),
        point(2, { completed: 3, imports: 2 }),
      ],
      1,
    ],
    [[point(2, { completed: null, imports: 2 })], 4],
    [[], 4],
    [[point(2, { completed: 2, imports: 2 })], 0],
  ]) {
    const recorded = await recordEvidence(
      { version: 1, rules: [rule], observations },
      { project: "external", scenario: "retry", out: root },
    );
    const file = join(recorded.directory, "run.json"),
      run = await readRun(file),
      report = savedReport(run);
    assert.equal(report.project, "external");
    for (const format of ["text", "json", "html", "junit"]) {
      const output = cli("report", file, "--format", format, "--check");
      assert.equal(output.status, expected, output.stderr);
      assert.match(output.stdout, /jobs.once/);
      assert.match(output.stdout, /completed/);
      assert.equal(cli("report", file, "--format", format).status, 0);
      if (format === "json")
        assert.deepEqual(JSON.parse(output.stdout), report);
      if (format === "html") {
        assert.ok(!output.stdout.includes("test </script>"));
        assert.match(output.stdout, /&lt;rule&gt;/);
      }
      if (format === "junit") {
        assert.match(output.stdout, /tests="1"/);
        assert.match(output.stdout, /system-out/);
      }
    }
    if (expected === 4)
      assert.match(renderSavedReport(run, "text"), /missing|No observation/);
    if (expected === 1) {
      const f = report.findings.find((f) => f.status === "FAIL");
      assert.deepEqual(
        [f.point, f.occurrence, f.actual, f.expected],
        ["after-retry", 2, 3, 2],
      );
      assert.equal(f.provenance.kind, "integration-test");
    }
  }
  const legacy = await readRun("sample-run/all-receipts/run.json");
  assert.equal(savedReport(legacy).status, "FAIL");
  for (const format of ["text", "json", "html", "junit"])
    assert.match(renderSavedReport(legacy, format), /inventory.capacity/);
  const malformed = join(root, "malformed.json");
  await writeFile(malformed, "{}");
  assert.equal(cli("report", malformed).status, 2);
  const duplicate = JSON.parse(
    await readFile("sample-run/reference/run.json", "utf8"),
  );
  duplicate.scenario.rules.push(duplicate.scenario.rules[0]);
  await writeFile(malformed, JSON.stringify(duplicate));
  assert.equal(cli("report", malformed).status, 2);
  assert.equal(
    cli("report", "sample-run/reference/run.json", "--format", "bad").status,
    2,
  );
  assert.equal(
    cli("assess", "examples/observations.json", "--check").status,
    2,
  );
});
