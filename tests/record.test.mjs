import test from "node:test";
import assert from "node:assert/strict";
import {
  mkdtemp,
  mkdir,
  readFile,
  readdir,
  writeFile,
  rm,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawn } from "node:child_process";
import { runInNewContext } from "node:vm";
import { recordEvidence, applicationRunSchema } from "../dist/index.js";
import { catalog, projectRun, studioPage } from "../dist/studio.js";
import { compareEvidence, compatibility } from "../dist/comparison.js";
import { ContentWorker } from "../examples/content-ingestion/worker.mjs";

const rule = {
  id: "content.once",
  description: "Completion matches logical imports",
  phase: "after-run",
  left: "completed",
  op: "eq",
  right: "imports",
};
const point = (
  name = "drained",
  occurrence = 1,
  metrics = { completed: 3, imports: 2 },
) => ({
  point: name,
  occurrence,
  phase: "after-run",
  metrics,
  provenance: {
    kind: "integration-test",
    source: "content-test",
    capturedAt: "2026-12-02T00:00:00.000Z",
  },
});
const evidence = (observations = [point()]) => ({
  version: 1,
  rules: [rule],
  observations,
});
const metadata = {
  project: "content-api",
  scenario: "import",
  build: "before",
};
async function temp(t) {
  const dir = await mkdtemp(join(tmpdir(), "il-record-"));
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }));
  return dir;
}
function cli(args) {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, ["dist/cli.js", ...args]);
    let stdout = "",
      stderr = "";
    child.stdout.on("data", (x) => {
      stdout += x;
    });
    child.stderr.on("data", (x) => {
      stderr += x;
    });
    child.on("error", reject);
    child.on("exit", (status) => resolve({ status, stdout, stderr }));
  });
}

test("recording preserves provenance and exact failed operands in an inspectable immutable run", async (t) => {
  const out = await temp(t);
  const result = await recordEvidence(evidence(), { ...metadata, out });
  assert.equal(result.status, "FAIL");
  const [f] = result.findings;
  assert.deepEqual(
    [
      f.id,
      f.point,
      f.occurrence,
      f.actualOperand,
      f.actual,
      f.expectedOperand,
      f.expected,
    ],
    ["content.once", "drained", 1, "completed", 3, "imports", 2],
  );
  const stored = applicationRunSchema.parse(
    JSON.parse(await readFile(join(result.directory, "run.json"), "utf8")),
  );
  assert.deepEqual(stored.observations, evidence().observations);
  assert.deepEqual(
    JSON.parse(await readFile(join(result.directory, "results.json"), "utf8")),
    { status: result.status, findings: result.findings },
  );
  for (const invented of ["schedule", "events", "postgres", "receipts"])
    assert.equal(invented in stored, false);
  assert.equal((await catalog(out, "test")).runs[0].status, "FAIL");
});

test("null, missing measurements and absent phases stay inconclusive; failure has precedence", async (t) => {
  const out = await temp(t);
  for (const observations of [
    [],
    [point("drained", 1, {})],
    [point("drained", 1, { completed: null, imports: 2 })],
    [{ ...point(), phase: "before-run" }],
  ]) {
    const r = await recordEvidence(evidence(observations), {
      ...metadata,
      out,
    });
    assert.equal(r.status, "INCONCLUSIVE");
  }
  const mixed = await recordEvidence(
    evidence([point(), point("missing", 1, {})]),
    { ...metadata, out },
  );
  assert.equal(mixed.status, "FAIL");
});

test("invalid identities, provenance, metrics and versions do not create artifacts", async (t) => {
  const out = await temp(t);
  for (const input of [
    { ...evidence(), version: 2 },
    evidence([point(), point()]),
    evidence([{ ...point(), provenance: undefined }]),
    evidence([{ ...point(), occurrence: 0 }]),
    evidence([point("drained", 1, { completed: Infinity })]),
    evidence([
      {
        ...point(),
        provenance: { ...point().provenance, password: "never-store" },
      },
    ]),
  ])
    await assert.rejects(recordEvidence(input, { ...metadata, out }));
  await assert.rejects(
    recordEvidence(evidence(), { ...metadata, project: "../escape", out }),
  );
  assert.deepEqual(await readdir(out), []);
});

test("parallel writers publish complete unique runs and ignore interrupted staging directories", async (t) => {
  const out = await temp(t);
  const pending = join(out, ".pending-simulated-process-termination");
  await mkdir(pending);
  await writeFile(join(pending, "run.json"), '{"kind":');
  const completed = await Promise.all(
    Array.from({ length: 20 }, () =>
      recordEvidence(evidence(), { ...metadata, out }),
    ),
  );
  assert.equal(new Set(completed.map((r) => r.run.id)).size, 20);
  const data = await catalog(out, "test");
  assert.equal(data.runs.length, 20);
  assert.deepEqual(data.issues, []);
  assert.equal(await readFile(join(pending, "run.json"), "utf8"), '{"kind":');
  for (const r of completed)
    assert.equal(
      JSON.parse(await readFile(join(r.directory, "results.json"))).status,
      "FAIL",
    );
});

test("comparison matches stable points and repeated occurrences; added/removed/missing rows remain visible", async (t) => {
  const out = await temp(t);
  const make = async (obs, options = {}) =>
    projectRun(
      (await recordEvidence(evidence(obs), { ...metadata, out, ...options }))
        .run,
    );
  const a = await make([
    point("retry", 1),
    point("retry", 2),
    point("removed"),
  ]);
  const b = await make([
    point("added"),
    point("retry", 2, {}),
    point("retry", 1, { completed: 2, imports: 2 }),
  ]);
  const compared = compareEvidence(a, b);
  assert.equal(compared.reason, null);
  assert.equal(compared.findings.length, 4);
  assert.equal(compared.findings[0].after.status, "PASS");
  assert.equal(compared.findings[0].after.observation, 2);
  assert.equal(compared.findings[1].after.status, "INCONCLUSIVE");
  assert.equal(compared.findings[2].after, undefined);
  assert.equal(compared.findings[3].before, undefined);
  assert.equal(compared.observations.length, 4);
  const absent = compareEvidence(a, await make([]));
  assert.equal(absent.reason, null);
  assert.equal(absent.observations.length, 3);
  assert.ok(absent.observations.every((pair) => pair.after === undefined));
  assert.match(compatibility(a, await make([point("unrelated")])), /No shared/);
  assert.match(compatibility(a, { ...a, project: "other" }), /Projects/);
  assert.match(compatibility(a, { ...a, scenarioId: "other" }), /Scenarios/);
  assert.match(
    compatibility(a, { ...a, rules: [{ ...rule, op: "gte" }] }),
    /Rule definitions/,
  );
  assert.match(compatibility(a, { ...a, rules: [] }), /Rule definitions/);
  assert.match(
    compatibility(a, { ...a, kind: "inventory-fixture" }),
    /different sources/,
  );
});

test("old inventory and new application runs coexist and portable Studio embeds the comparison engine", async (t) => {
  const out = await temp(t);
  const legacy = JSON.parse(
    await readFile(
      new URL("../sample-run/reference/run.json", import.meta.url),
    ),
  );
  await mkdir(join(out, "legacy"));
  await writeFile(join(out, "legacy", "run.json"), JSON.stringify(legacy));
  await recordEvidence(evidence(), { ...metadata, out });
  const data = await catalog(out, "mixed");
  assert.equal(data.runs.length, 2);
  assert.deepEqual(data.issues, []);
  assert.match(compatibility(data.runs[0], data.runs[1]), /different sources/);
  const page = await studioPage({ root: out, output: "offline.html" });
  assert.match(page, /function compareEvidence/);
  assert.match(page, /No execution trace was supplied/);
});

test("record CLI saves failed/inconclusive runs, uses exit codes, and supports separate concurrent processes", async (t) => {
  const root = await temp(t),
    out = join(root, "runs"),
    file = join(root, "input.json");
  const args = [
    "record",
    file,
    "--project",
    "content-api",
    "--scenario",
    "import",
    "--build",
    "local-before",
    "--out",
    out,
  ];
  await writeFile(file, JSON.stringify(evidence()));
  const writers = await Promise.all(Array.from({ length: 4 }, () => cli(args)));
  for (const r of writers) {
    assert.equal(r.status, 1, r.stderr);
    assert.match(r.stdout, /Artifacts/);
  }
  assert.equal((await catalog(out, "parallel")).runs.length, 4);
  await writeFile(
    file,
    JSON.stringify(evidence([point("done", 1, { completed: 2, imports: 2 })])),
  );
  assert.equal((await cli(args)).status, 0);
  await writeFile(file, JSON.stringify(evidence([])));
  assert.equal((await cli(args)).status, 4);
  assert.equal((await cli(["record", file])).status, 2);
  await writeFile(file, "{}");
  assert.equal((await cli(args)).status, 2);
  await writeFile(file, JSON.stringify(evidence()));
  const blocked = join(root, "not-a-directory");
  await writeFile(blocked, "preserve");
  assert.equal((await cli([...args.slice(0, -1), blocked])).status, 3);
  assert.equal(await readFile(blocked, "utf8"), "preserve");
});

test("executed content worker keeps transcript identity across retries and demonstrates rule weakness", async () => {
  const worker = new ContentWorker();
  const job = {
    id: "short",
    platform: "YouTube Shorts",
    transcript: "Synthetic words here",
  };
  worker.accept(job);
  await worker.process(job.id);
  worker.accept(job);
  await worker.process(job.id);
  assert.equal(worker.transcripts.get(job.id).words, 3);
  assert.deepEqual(worker.summary("incorrect"), {
    jobsAccepted: 1,
    jobsCompleted: 2,
    uniqueTranscripts: 1,
    uniqueLogicalImports: 1,
  });
  assert.deepEqual(worker.summary("corrected"), {
    jobsAccepted: 1,
    jobsCompleted: 1,
    uniqueTranscripts: 1,
    uniqueLogicalImports: 1,
  });
});

test("Studio renders added, removed, empty and inconclusive application observations without inventing values", async (t) => {
  const out = await temp(t);
  const make = async (observations) =>
    projectRun(
      (await recordEvidence(evidence(observations), { ...metadata, out })).run,
    );
  const before = await make([point("retry", 1), point("retry", 2)]);
  const after = await make([point("retry", 1, {}), point("added", 1)]);
  const emptyRun = await make([]);
  const comparisonJs = (
    await readFile(new URL("../dist/comparison.js", import.meta.url), "utf8")
  ).replace(/^export /gm, "");
  const ui = await readFile(
    new URL("../studio/studio.js", import.meta.url),
    "utf8",
  );
  const render = (a, b) => {
    const elements = new Map();
    for (const id of ["main", "source", "crumb", "catalog"])
      elements.set(id, {
        addEventListener() {},
        innerHTML: "",
        textContent: "",
      });
    elements.get("catalog").textContent = JSON.stringify({
      label: "test",
      issues: [],
      runs: [a, b],
    });
    runInNewContext(comparisonJs + "\n" + ui, {
      document: {
        getElementById: (id) => elements.get(id),
        querySelectorAll: () => [],
        querySelector: () => ({ addEventListener() {} }),
      },
      location: { hash: `#compare/${a.id}/${b.id}` },
      window: { addEventListener() {} },
    });
    return elements.get("main").innerHTML;
  };
  const html = render(before, after);
  assert.match(html, /Added observation/);
  assert.match(html, /Removed observation/);
  assert.match(html, /Inconclusive/);
  assert.doesNotMatch(html, /NaN|undefined/);
  assert.match(render(before, emptyRun), /Removed observation/);
  assert.match(
    render(emptyRun, { ...emptyRun, id: crypto.randomUUID() }),
    /Missing phase/,
  );
});
