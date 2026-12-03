import test from "node:test";
import { get } from "node:http";
import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile, readFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { spawnSync } from "node:child_process";
import { catalog, studioPage, serveStudio } from "../dist/studio.js";
const sample = JSON.parse(
  await readFile(
    new URL("../sample-run/reference/run.json", import.meta.url),
    "utf8",
  ),
);
function getData(html) {
  const match = /<script[^>]*id="catalog"[^>]*>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(match);
  return JSON.parse(match[1]);
}
async function temp(t) {
  const path = await mkdtemp(join(tmpdir(), "il-studio-"));
  t.after(() =>
    rm(path, { recursive: true, force: true, maxRetries: 3, retryDelay: 150 }),
  );
  return path;
}
async function record(dir, name, value) {
  await mkdir(join(dir, name));
  await writeFile(
    join(dir, name, "run.json"),
    typeof value === "string" ? value : JSON.stringify(value),
  );
}
test("Studio loads v0.1 evidence and recomputes the verdict", async () => {
  const data = getData(
    await studioPage({ samples: true, output: "portable.html" }),
  );
  assert.equal(data.label, "Bundled samples");
  assert.equal(data.live, false);
  assert.equal(data.runs.length, 4);
  assert.equal(data.issues.length, 0);
  assert.deepEqual(data.runs.map((r) => r.status).sort(), [
    "FAIL",
    "FAIL",
    "FAIL",
    "PASS",
  ]);
  assert.equal(new Set(data.runs.map((r) => r.signature)).size, 1);
});
test("an explicit directory handles empty and incomplete runs plus duplicate IDs", async (t) => {
  const dir = await temp(t);
  assert.equal(getData(await studioPage({ root: dir })).runs.length, 0);
  await record(dir, "a", sample);
  await record(dir, "b", sample);
  await record(dir, "torn", "{");
  await mkdir(join(dir, "empty"));
  const data = await catalog(dir, "test");
  assert.equal(data.runs.length, 1);
  assert.equal(data.issues.length, 2);
  assert.ok(data.issues.some((s) => s.includes("duplicate")));
  await assert.rejects(studioPage({ root: join(dir, "missing") }), {
    code: "ENOENT",
  });
});
test("a changed rule or initial fixture gets a separate comparison group", async (t) => {
  const dir = await temp(t),
    altered = structuredClone(sample);
  altered.id = crypto.randomUUID();
  altered.scenario.initialStock++;
  await record(dir, "original", sample);
  await record(dir, "altered", altered);
  const data = await catalog(dir, "test");
  assert.equal(new Set(data.runs.map((r) => r.signature)).size, 2);
});
test("embedded labels remain data in the standalone HTML page", async (t) => {
  const dir = await temp(t);
  const a = structuredClone(sample);
  a.scenario.name = "Sample </script><em>probe</em>";
  await record(dir, "sample", a);
  const html = await studioPage({ root: dir, output: "x.html" });
  assert.equal(getData(html).runs[0].name, a.scenario.name);
  assert.ok(!html.includes(a.scenario.name));
});
test("local server refreshes the catalog and restricts routes, hosts and methods", async (t) => {
  const dir = await temp(t);
  const server = await serveStudio({ root: dir, port: 0 });
  try {
    const url = "http://127.0.0.1:" + server.address().port;
    assert.equal(getData(await (await fetch(url)).text()).runs.length, 0);
    await record(dir, "new", sample);
    assert.equal(getData(await (await fetch(url)).text()).runs.length, 1);
    assert.equal((await fetch(url, { method: "POST" })).status, 405);
    assert.equal((await fetch(url + "/missing")).status, 404);
    const wrongHost = await new Promise((ok, fail) => {
      get(url, { headers: { Host: "unknown.local" } }, (res) => {
        res.resume();
        ok(res.statusCode);
      }).on("error", fail);
    });
    assert.equal(wrongHost, 403);
    const head = await fetch(url, { method: "HEAD" });
    assert.equal(head.status, 200);
    assert.equal(await head.text(), "");
  } finally {
    await new Promise((ok) => {
      server.close(ok);
      server.closeAllConnections();
    });
  }
});
test("CLI exports a new portable snapshot and preserves an existing output", async (t) => {
  const dir = await temp(t);
  const dest = join(dir, "studio.html");
  const cli = (...args) =>
    spawnSync(process.execPath, ["dist/cli.js", "studio", ...args], {
      encoding: "utf8",
    });
  const first = cli("--samples", "--export", dest);
  assert.equal(first.status, 0, first.stderr);
  const html = await readFile(dest, "utf8");
  assert.equal(getData(html).runs.length, 4);
  assert.notEqual(cli("--samples", "--export", dest).status, 0);
  assert.equal(await readFile(dest, "utf8"), html);
  assert.equal(cli("--samples", dir).status, 2);
  assert.equal(cli("--port", "99999").status, 2);
});
