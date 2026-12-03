import { spawnSync } from "node:child_process";
import { mkdtemp, mkdir, readdir, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";

const repo = fileURLToPath(new URL("../", import.meta.url));
const npmCli = process.env.npm_execpath;
if (!npmCli) throw new Error("Run via npm run test:package");
const root = await mkdtemp(join(tmpdir(), "il-packed-consumer-"));
function run(args, cwd) {
  const result = spawnSync(process.execPath, args, {
    cwd,
    encoding: "utf8",
    timeout: 120000,
  });
  if (result.status !== 0)
    throw new Error(result.stdout + result.stderr + (result.error ?? ""));
  console.log(result.stdout.trim());
}
try {
  const supplied = process.argv.slice(2).find((arg) => arg.endsWith(".tgz"));
  if (!supplied) run([npmCli, "pack", "--pack-destination", root], repo);
  const tarball = supplied ? resolve(supplied) : join(root, (await readdir(root)).find((f) => f.endsWith(".tgz")));
  assert.ok(tarball);
  const consumer = join(root, "consumer with spaces");
  await mkdir(consumer);
  await writeFile(
    join(consumer, "package.json"),
    JSON.stringify({
      name: "external-invariantlab-consumer",
      private: true,
      type: "module",
    }),
  );
  run(
    [
      npmCli,
      "install",
      process.argv.includes("--offline") ? "--offline" : "--prefer-offline",
      "--omit=optional",
      "--no-audit",
      "--no-fund",
      tarball,
    ],
    consumer,
  );
  await writeFile(
    join(consumer, "consumer.ts"),
    `
import { recordEvidence, assessEvidence, recordView, applicationRunSchema, projectRun, reduceFailure, verifyFailureEvidence, evaluateRegression } from "invariantlab-local";
import type { ApplicationEvidence } from "invariantlab-local";
const input: ApplicationEvidence = {
  version: 1,
  rules: [{ id: "jobs.once", description: "One completion per import", phase: "after-run", left: "completed", op: "eq", right: "imports" }],
  observations: [{ point: "drained", occurrence: 1, phase: "after-run", metrics: { completed: 3, imports: 2 },
    provenance: { kind: "integration-test", source: "external-consumer", capturedAt: new Date().toISOString() } }]
};
const result = await recordEvidence(input, { project: "consumer", scenario: "retry" });
applicationRunSchema.parse(result.run);
if (result.status !== "FAIL" || result.findings[0]?.point !== "drained" || result.findings[0]?.expected !== 2)
  throw new Error("Installed recorder did not produce expected evidence");
const minimal = reduceFailure(projectRun(result.run), { rule: "jobs.once", point: "drained", occurrence: 1 });
verifyFailureEvidence(minimal);
if (evaluateRegression(minimal, [{ ...input.observations[0], metrics: { completed: 2, imports: 2 } }]).status !== "PASS")
  throw new Error("Installed regression evaluator did not assess fresh measurements");
if (typeof assessEvidence !== "function" || typeof recordView !== "function") throw new Error("Missing public API");
console.log("Installed tarball TypeScript consumer: FAIL as expected; artifact saved at " + result.directory);
`,
  );
  await writeFile(
    join(consumer, "tsconfig.json"),
    JSON.stringify({
      compilerOptions: {
        module: "NodeNext",
        moduleResolution: "NodeNext",
        target: "ES2022",
        strict: true,
        skipLibCheck: false,
        outDir: "build",
      },
      include: ["consumer.ts"],
    }),
  );
  run(
    [
      join(repo, "node_modules/typescript/bin/tsc"),
      "--project",
      join(consumer, "tsconfig.json"),
    ],
    consumer,
  );
  run([npmCli, "exec", "--offline", "--", "invariantlab", "studio", "--export", "first-time.html"], consumer);
  const first = await (await import("node:fs/promises")).readFile(join(consumer,"first-time.html"),"utf8");
  assert.ok(first.includes("Bundled samples"));
  run([join(consumer, "build/consumer.js")], consumer);
  await writeFile(join(consumer, "provider.mjs"), `import { collectContentEvidence } from "invariantlab-local/examples/content-ingestion/provider";
const evidence = await collectContentEvidence("incorrect");
if (evidence.observations.at(-1).metrics.jobsCompleted !== 3) throw new Error("Installed provider was not executed");
console.log("Installed content provider executed its worker");
`);
  run([join(consumer, "provider.mjs")], consumer);
  const installed = join(consumer, "node_modules/invariantlab-local");
  const cli = join(installed,"dist/cli.js");
  run([cli, "validate", join(installed,"examples/recovery.yaml")], consumer);
  run([cli, "report", join(installed,"sample-run/reference/run.json")], consumer);
  const missing = spawnSync(process.execPath,[cli,"studio","deleted history"],{cwd:consumer,encoding:"utf8"});
  assert.equal(missing.status,3);
  assert.match(missing.stderr,/studio --samples/);
  // Exercise the local skill on real measurements in this consumer.
  run([join(installed,"examples/content-ingestion/run.mjs")], consumer);
  const history = join(consumer,".invariantlab/runs");
  const saved = await readdir(history);
  const exampleRuns = await Promise.all(saved.map(async (id) => ({ file: join(history,id,"run.json"), run: JSON.parse(await (await import("node:fs/promises")).readFile(join(history,id,"run.json"),"utf8")) })));
  const evidenceFile = exampleRuns.find((item) => item.run.build === "local-incorrect").file;
  for (const format of ["text", "json", "html", "junit"]) {
    const report = spawnSync(process.execPath,[cli,"report",evidenceFile,"--format",format,"--check"], {cwd:consumer,encoding:"utf8"});
    assert.equal(report.status,1,report.stderr);
    assert.match(report.stdout,/content.completed-once/);
    assert.match(report.stdout,/after-retry/);
    assert.match(report.stdout,/uniqueLogicalImports/);
    if(format === "json") assert.equal(JSON.parse(report.stdout).findings.find(f=>f.status==='FAIL').actual,3);
  }
  console.log("Installed application reports: text/JSON/HTML/JUnit, check exit 1, consumer path contains spaces.");
  const inconclusiveFile=join(consumer,"missing measurements.json");
  const incomplete=JSON.parse(await (await import("node:fs/promises")).readFile(evidenceFile,"utf8"));
  incomplete.observations=[];
  await writeFile(inconclusiveFile,JSON.stringify(incomplete));
  assert.equal(spawnSync(process.execPath,[cli,"report",inconclusiveFile,"--check"],{cwd:consumer}).status,4);
  const invalidFile=join(consumer,"invalid configuration.json");
  await writeFile(invalidFile,"{}");
  assert.equal(spawnSync(process.execPath,[cli,"report",invalidFile],{cwd:consumer}).status,2);
  const infra=spawnSync(process.execPath,[cli,"record",join(installed,"examples/content-evidence.json"),"--project","ci","--scenario","write","--out",join(consumer,"package.json")],{cwd:consumer,encoding:"utf8"});
  assert.equal(infra.status,3,infra.stderr);
  console.log("Installed CI outcomes verified: failure 1, inconclusive 4, invalid input 2, write infrastructure failure 3.");
  const {Client} = await import("@modelcontextprotocol/client");
  const {StdioClientTransport} = await import("@modelcontextprotocol/client/stdio");
  const client = new Client({name:"release-inspector",version:"1"});
  try {
    await client.connect(new StdioClientTransport({command:process.execPath,args:[cli,"mcp","--root",history],cwd:consumer}));
    const call = async (name,args) => JSON.parse((await client.callTool({name,arguments:args})).content[0].text);
    const runs = (await call("list_runs",{})).runs.filter(r=>r.project === "content-api");
    const bad=runs.find(r=>r.status==="FAIL"), good=runs.find(r=>r.status==="PASS");
    const {findings:[f]} = await call("failed_rules",{runId:bad.id});
    const named={runId:bad.id,point:f.point,occurrence:f.occurrence};
    const obs=await call("explain_observation",named);
    assert.equal(obs.metrics.jobsCompleted,3);
    const reduced=await call("minimal_failure",{...named,rule:f.id});
    assert.deepEqual([reduced.finding.id,reduced.finding.actual,reduced.finding.expected],["content.completed-once",3,2]);
    const pair=await call("compare_runs",{beforeId:bad.id,afterId:good.id});
    assert.equal(pair.reason,null);
    const corrected=pair.findings.find(p=>p.before?.id===f.id && p.before.point===f.point && p.before.occurrence===f.occurrence).after;
    assert.deepEqual([corrected.status,corrected.actual,corrected.expected],["PASS",2,2]);
    console.log("Installed MCP skill exercise:",bad.id,f.id,f.point,"3 != 2;",good.id,"2 = 2 PASS");
  } finally {await client.close();}
  // Also exercise the installed CLI, not a source-tree executable.
  run(
    [
      join(consumer, "node_modules/invariantlab-local/dist/cli.js"),
      "studio",
      "--export",
      join(consumer, "studio.html"),
    ],
    consumer,
  );
  console.log(
    "PASS: packed npm package, public declarations, reducer/regression API, executed content provider and installed Studio export.",
  );
} finally {
  await rm(root, { recursive: true, force: true, maxRetries: 3 });
}
